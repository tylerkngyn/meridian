import { fileURLToPath } from 'node:url'
import {
  ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack,
  aws_apigatewayv2 as gateway, aws_cloudwatch as cloudwatch, aws_dynamodb as dynamodb,
  aws_iam as iam, aws_lambda as lambda, aws_logs as logs, aws_sqs as sqs,
  aws_stepfunctions as sfn, aws_stepfunctions_tasks as tasks,
  type StackProps,
} from 'aws-cdk-lib'
import { WebSocketLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations'
import { DynamoEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources'
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs'
import type { Construct } from 'constructs'

export interface MultiplayerStackProps extends StackProps {
  allowedOrigins?: string[]
  /** Requires an existing regional API Gateway CloudWatch role; does not change that singleton account setting. */
  enableAccessLogs?: boolean
}

/** A backend-only stack. Point the existing Vite frontend at its WebSocketUrl output. */
export class MultiplayerStack extends Stack {
  constructor(scope: Construct, id: string, props: MultiplayerStackProps = {}) {
    super(scope, id, props)
    const stageName = 'live'
    const allowedOrigins = props.allowedOrigins ?? ['http://localhost:5173', 'http://127.0.0.1:5173']
    const table = new dynamodb.Table(this, 'Rooms', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'ttl',
      stream: dynamodb.StreamViewType.NEW_IMAGE,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      // This is an explicitly disposable MVP stack. Export any results before teardown.
      removalPolicy: RemovalPolicy.DESTROY,
    })
    const api = new gateway.WebSocketApi(this, 'WebSocket', {
      apiName: `${this.stackName}-multiplayer`,
      routeSelectionExpression: '$request.body.type',
    })
    const endpoint = `https://${api.apiId}.execute-api.${this.region}.${this.urlSuffix}/${stageName}`
    const baseEnvironment = { TABLE_NAME: table.tableName, WEBSOCKET_MANAGEMENT_ENDPOINT: endpoint }
    const createFunction = (name: string, entry: string, environment: Record<string, string> = {}) => {
      const logGroup = new logs.LogGroup(this, `${name}Logs`, { retention: logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY })
      const role = new iam.Role(this, `${name}Role`, { assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com') })
      logGroup.grantWrite(role)
      return new NodejsFunction(this, name, {
        entry: fileURLToPath(new URL(`../multiplayer/aws/${entry}.ts`, import.meta.url)),
        depsLockFilePath: fileURLToPath(new URL('../package-lock.json', import.meta.url)),
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: 'handler',
        role,
        memorySize: 256,
        timeout: Duration.seconds(30),
        environment: { ...baseEnvironment, ...environment },
        logGroup,
        bundling: {
          format: OutputFormat.ESM, target: 'node22', minify: true, sourceMap: true, externalModules: [],
          banner: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
        },
      })
    }
    const commands = createFunction('Commands', 'socketHandler', { ALLOWED_ORIGINS: JSON.stringify(allowedOrigins) })
    const timer = createFunction('Timer', 'timerHandler')
    for (const handler of [commands, timer]) {
      table.grant(handler, 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem')
    }
    const manageConnections = new iam.PolicyStatement({
      actions: ['execute-api:ManageConnections'],
      resources: [this.formatArn({ service: 'execute-api', resource: api.apiId, resourceName: `${stageName}/POST/@connections/*`, arnFormat: ArnFormat.SLASH_RESOURCE_NAME })],
    })
    commands.addToRolePolicy(manageConnections)
    timer.addToRolePolicy(manageConnections)
    const integration = new WebSocketLambdaIntegration('CommandsIntegration', commands)
    api.addRoute('$connect', { integration })
    api.addRoute('$disconnect', { integration })
    api.addRoute('$default', { integration })
    const accessLogs = props.enableAccessLogs ? new logs.LogGroup(this, 'AccessLogs', { retention: logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }) : undefined
    new gateway.CfnStage(this, 'Stage', {
      apiId: api.apiId, stageName, autoDeploy: true,
      defaultRouteSettings: { throttlingBurstLimit: 40, throttlingRateLimit: 20 },
      ...(accessLogs ? { accessLogSettings: {
        destinationArn: accessLogs.logGroupArn,
        format: JSON.stringify({ requestId: '$context.requestId', connectionId: '$context.connectionId', route: '$context.routeKey', status: '$context.status' }),
      } } : {}),
    })

    const invoke = (name: string) => new tasks.LambdaInvoke(this, name, { lambdaFunction: timer, payloadResponseOnly: true })
      .addRetry({ errors: ['States.TaskFailed'], interval: Duration.seconds(2), backoffRate: 2, maxAttempts: 8 })
    const inspect = invoke('InspectMatch')
    const advance = invoke('AdvanceRound')
    const wait = new sfn.Wait(this, 'WaitForAbsoluteDeadline', { time: sfn.WaitTime.timestampPath('$.waitUntil') })
    const done = new sfn.Succeed(this, 'MatchComplete')
    const choice = new sfn.Choice(this, 'HasNextDeadline')
      .when(sfn.Condition.booleanEquals('$.done', true), done)
      .otherwise(wait)
    inspect.next(choice)
    wait.next(advance)
    advance.next(choice)
    const stateLogs = new logs.LogGroup(this, 'ProgressionLogs', { retention: logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY })
    const progression = new sfn.StateMachine(this, 'RoundProgression', {
      definitionBody: sfn.DefinitionBody.fromChainable(inspect),
      stateMachineType: sfn.StateMachineType.STANDARD,
      timeout: Duration.hours(3),
      logs: { destination: stateLogs, level: sfn.LogLevel.ERROR, includeExecutionData: false },
      tracingEnabled: false,
    })
    const scheduler = createFunction('Scheduler', 'scheduler', { STATE_MACHINE_ARN: progression.stateMachineArn })
    table.grant(scheduler, 'dynamodb:GetItem')
    progression.grantStartExecution(scheduler)
    // Narrow execution ARNs; no grantRead() wildcard over every state machine is needed.
    scheduler.addToRolePolicy(new iam.PolicyStatement({
      actions: ['states:DescribeExecution', 'states:RedriveExecution'],
      resources: [this.formatArn({ service: 'states', resource: 'execution', resourceName: `${progression.stateMachineName}:*`, arnFormat: ArnFormat.COLON_RESOURCE_NAME })],
    }))
    const outboxFailures = new sqs.Queue(this, 'SchedulingFailures', {
      encryption: sqs.QueueEncryption.SQS_MANAGED, retentionPeriod: Duration.days(14), removalPolicy: RemovalPolicy.DESTROY,
    })
    scheduler.addEventSource(new DynamoEventSource(table, {
      startingPosition: lambda.StartingPosition.TRIM_HORIZON,
      batchSize: 10,
      bisectBatchOnError: true,
      reportBatchItemFailures: true,
      retryAttempts: 10,
      maxRecordAge: Duration.hours(23),
      onFailure: new SqsDlq(outboxFailures),
      filters: [lambda.FilterCriteria.filter({ eventName: ['INSERT', 'MODIFY'], dynamodb: { NewImage: { entity: { S: ['room'] } } } })],
    }))
    new cloudwatch.Alarm(this, 'ProgressionFailureAlarm', {
      metric: progression.metricFailed(), threshold: 1, evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'A match timer failed. Review execution and redrive after resolving the cause.',
    })
    new cloudwatch.Alarm(this, 'OutboxFailureAlarm', {
      metric: outboxFailures.metricApproximateNumberOfMessagesVisible(), threshold: 1, evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'Durable match scheduling requires recovery. Replay the scheduler for the affected room.',
    })
    new CfnOutput(this, 'WebSocketUrl', { value: `wss://${api.apiId}.execute-api.${this.region}.${this.urlSuffix}/${stageName}` })
    new CfnOutput(this, 'TableName', { value: table.tableName })
    new CfnOutput(this, 'StateMachineArn', { value: progression.stateMachineArn })
    new CfnOutput(this, 'SchedulerFunctionName', { value: scheduler.functionName })
    new CfnOutput(this, 'SchedulingFailuresQueueUrl', { value: outboxFailures.queueUrl })
  }
}
