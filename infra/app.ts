#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib'
import { MultiplayerStack } from './stack.ts'

const app = new App()
const origins = app.node.tryGetContext('allowedOrigins') as unknown
const allowedOrigins = typeof origins === 'string' ? origins.split(',').map((origin) => origin.trim()).filter(Boolean) : undefined
if (allowedOrigins?.some((origin) => {
  try {
    const url = new URL(origin)
    return url.origin !== origin || (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1')
  } catch { return true }
})) throw new Error('allowedOrigins must be comma-separated HTTPS origins (or localhost for development).')
new MultiplayerStack(app, 'MeridianMultiplayer', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1' },
  allowedOrigins,
  enableAccessLogs: app.node.tryGetContext('enableAccessLogs') === 'true',
})
Tags.of(app).add('Application', 'Meridian')
app.synth()
