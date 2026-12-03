import { useState, type FormEvent } from 'react'
import type { MatchResult, RoomSnapshot } from '../../multiplayer/shared'
import { CountryFlag } from '../components/CountryFlag'
import type { MultiplayerClient } from './useMultiplayer'
import './multiplayer.css'

interface MultiplayerPanelProps {
  multiplayer: MultiplayerClient
  onExit: () => void
}

function Standings({ snapshot, result }: { snapshot?: RoomSnapshot; result?: MatchResult }) {
  const rows = result?.standings ?? [...(snapshot?.players ?? [])]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map((player, index, players) => ({
      playerId: player.id, name: player.name, score: player.score, left: player.left,
      rank: players.findIndex((candidate) => candidate.score === player.score) + 1 || index + 1,
    }))
  return (
    <table className="mp-standings" data-testid="multiplayer-standings">
      <caption className="sr-only">Match standings</caption>
      <thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">Points</th></tr></thead>
      <tbody>
        {rows.map((player) => (
          <tr key={player.playerId}>
            <td>{player.rank}</td><th scope="row">{player.name}{player.left ? ' · left' : ''}</th>
            <td>{player.score.toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SavedRounds({ result }: { result: MatchResult }) {
  return (
    <details className="mp-saved-rounds">
      <summary>Review all {result.roundCount} rounds</summary>
      <ol>
        {result.rounds.map((round) => (
          <li key={round.roundId}>
            <strong>{round.number}. {round.countryName}</strong>
            <ul>
              {round.results.map((answer) => <li key={answer.playerId}>{answer.name}: {answer.correct ? 'Correct' : answer.countryCode ? 'Incorrect' : 'No answer'} · +{answer.points}</li>)}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  )
}

export function MultiplayerPanel({ multiplayer: client, onExit }: MultiplayerPanelProps) {
  const [name, setName] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [copied, setCopied] = useState(false)
  const snapshot = client.snapshot
  const player = snapshot?.players.find((item) => item.id === client.playerId)
  const isHost = snapshot?.hostId === client.playerId
  const connected = client.connectionStatus === 'connected'
  const players = snapshot?.players.filter((item) => !item.left) ?? []
  const readyToStart = players.length >= 2 && players.every((item) => item.connected && item.ready)
  const statusText = {
    idle: 'Not connected', connecting: 'Connecting…', connected: 'Connected',
    reconnecting: 'Reconnecting to your seat…', offline: 'Connection unavailable', unconfigured: 'Multiplayer is not configured',
  }[client.connectionStatus]
  const result = snapshot?.result ?? client.history[0]
  const restoredResults = !snapshot && result

  const create = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim()) void client.createRoom(name)
  }
  const join = () => {
    if (name.trim() && inviteCode.trim().length === 6) void client.joinRoom(inviteCode, name)
  }
  const exit = async () => {
    if (!client.playerId) onExit()
    else if (await client.leaveRoom()) onExit()
  }

  return (
    <section className={`panel mp-panel mp-panel--${snapshot?.phase ?? 'entry'}`} aria-label="Multiplayer match">
      <div className="mp-panel-heading">
        <div>
          <p className="mp-eyebrow">Private country matches</p>
          <h2 className="panel-title">Multiplayer Locate</h2>
        </div>
        {!client.playerId && <button type="button" className="btn-ghost mp-back" onClick={onExit}>Back to Meridian</button>}
      </div>
      <p className={`mp-connection ${connected ? 'mp-connection--online' : ''}`} role="status">
        <span className="mp-status-dot" aria-hidden />{statusText}
      </p>
      {(client.connectionStatus === 'reconnecting' || client.connectionStatus === 'connecting') && client.playerId && (
        <p className="panel-copy">Your identity and accepted answers are saved. The round clock keeps running while you reconnect.</p>
      )}
      {client.error && <p className="mp-error" role="alert">{client.error}</p>}
      {client.notice && <p className="mp-notice" role="status">{client.notice}</p>}
      {client.connectionStatus === 'offline' && (
        <button type="button" className="btn-secondary" onClick={client.retryConnection}>Retry connection</button>
      )}
      {client.connectionStatus === 'unconfigured' && (
        <p className="panel-copy">Multiplayer is not available on this deployment yet. Single-player modes are ready to play.</p>
      )}

      {!client.playerId && !snapshot && client.connectionStatus !== 'unconfigured' && (
        <form className="mp-entry" onSubmit={create}>
          <p className="panel-copy">Play with 2–8 people on the same map. Everyone gets the same country prompt, and the server scores accuracy and speed.</p>
          <label className="mp-field">
            <span>Display name</span>
            <input className="field" value={name} maxLength={24} required autoComplete="nickname"
              onChange={(event) => setName(event.target.value)} placeholder="Your name" />
          </label>
          <button type="submit" className="btn-primary" disabled={!connected || client.pending || !name.trim()}>
            {client.pending ? 'Please wait…' : 'Create room'}
          </button>
          <div className="mp-divider"><span>or join friends</span></div>
          <label className="mp-field">
            <span>Invite code</span>
            <input className="field mp-code-input" value={inviteCode} maxLength={6} autoComplete="off" spellCheck={false}
              onChange={(event) => setInviteCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="ABC123" />
          </label>
          <button type="button" className="btn-secondary" onClick={join}
            disabled={!connected || client.pending || !name.trim() || inviteCode.trim().length !== 6}>Join room</button>
        </form>
      )}

      {!client.playerId && client.savedMatches.length > 0 && (
        <div className="mp-saved-matches">
          <h3 className="mp-section-title">Room history</h3>
          <p className="mp-help">Rooms you joined stay here. Completed results are available while the server retains them.</p>
          <ul>
            {client.savedMatches.map((match) => (
              <li key={match.roomCode}>
                <span>{match.roomCode} · {new Date(match.finishedAt ?? match.savedAt).toLocaleDateString()}</span>
                <button type="button" className="btn-ghost" disabled={!connected} onClick={() => client.reviewMatch(match.roomCode)}>Review {match.roomCode}</button>
              </li>
            ))}
          </ul>
          {client.historyNotice && <p className="mp-help" role="status">{client.historyNotice}</p>}
          {client.history.map((match) => <details key={match.matchId}>
            <summary>Results for {match.roomCode}</summary>
            <Standings result={match} /><SavedRounds result={match} />
          </details>)}
        </div>
      )}

      {snapshot && (
        <>
          <div className="mp-room-bar">
            <div><span className="mp-label">Invite code</span><strong className="mp-room-code" data-testid="room-code">{snapshot.roomCode}</strong></div>
            <button type="button" className="btn-ghost" onClick={() => {
              void navigator.clipboard?.writeText(snapshot.roomCode).then(() => setCopied(true)).catch(() => setCopied(false))
            }}>{copied ? 'Copied' : 'Copy code'}</button>
          </div>
          <span className="sr-only" data-testid="multiplayer-phase">{snapshot.phase}</span>
          {snapshot.phase === 'lobby' && (
            <>
              <h3 className="mp-section-title">Lobby · {players.length}/8 players</h3>
              <ul className="mp-player-list" aria-label="Players in room">
                {players.map((item) => (
                  <li key={item.id}>
                    <div><strong>{item.name}</strong>{item.id === client.playerId && <span className="mp-player-tag">you</span>}{item.id === snapshot.hostId && <span className="mp-player-tag">host</span>}</div>
                    <span className={item.connected && item.ready ? 'mp-ready' : 'mp-player-status'}>{!item.connected ? 'Disconnected' : item.ready ? 'Ready' : 'Not ready'}</span>
                  </li>
                ))}
              </ul>
              <p className="panel-copy">{snapshot.roundCount} rounds. One answer each round. Everyone must be connected and ready before the host starts.</p>
              {!players.find((item) => item.id === snapshot.hostId)?.connected && <p className="mp-notice">The host is disconnected. Their seat stays reserved until they reconnect or leave.</p>}
              <div className="mp-actions">
                <button type="button" className={player?.ready ? 'btn-secondary' : 'btn-primary'}
                  disabled={!connected || client.pending} onClick={() => void client.setReady(!player?.ready)}>
                  {player?.ready ? 'Not ready' : 'Ready'}
                </button>
                {isHost && <button type="button" className="btn-primary" disabled={!connected || client.pending || !readyToStart} onClick={() => void client.startMatch()}>Start match</button>}
              </div>
              {isHost && !readyToStart && <p className="mp-help">{players.length < 2 ? 'Share the invite code with at least one other player.' : 'Waiting for every player to be ready.'}</p>}
            </>
          )}
          {(snapshot.phase === 'round' || snapshot.phase === 'round-result') && snapshot.round && (
            <>
              <div className="mp-round-topline">
                <p className="mp-eyebrow" data-testid="multiplayer-round">Round {snapshot.round.number} / {snapshot.roundCount}</p>
                <span className="mp-clock" role="timer" aria-label="Round time remaining">{client.secondsRemaining}s</span>
              </div>
              <h3 className="mp-prompt" data-testid="multiplayer-prompt">Find {snapshot.round.prompt.name}</h3>
              {snapshot.phase === 'round' ? (
                <p className="mp-round-guidance" role="status">
                  {client.submitting ? 'Submitting your answer…' : snapshot.submission ? 'Answer accepted. Waiting for the round to finish.' : client.secondsRemaining <= 0 ? 'Time is up. Waiting for round results…' : connected ? 'Click a country on the map to lock your answer.' : 'Reconnecting. Your accepted answer is safe.'}
                </p>
              ) : (
                <div className="mp-round-results">
                  <p className="panel-copy">{snapshot.round.answerCode && <CountryFlag code={snapshot.round.answerCode} className="country-flag-sm" title={snapshot.round.prompt.name} />} {snapshot.round.prompt.name} · {snapshot.round.number >= snapshot.roundCount ? 'Final results' : 'Next round'} in {client.secondsRemaining}s</p>
                  <ul aria-label="Round results">
                    {snapshot.round.results?.map((answer) => (
                      <li key={answer.playerId}><span>{answer.name}</span><strong className={answer.correct ? 'mp-ready' : ''}>{answer.correct ? 'Correct' : answer.countryCode ? 'Incorrect' : 'No answer'} · +{answer.points}</strong></li>
                    ))}
                  </ul>
                </div>
              )}
              <h3 className="mp-section-title">Standings</h3>
              <Standings snapshot={snapshot} />
            </>
          )}
          {snapshot.phase === 'finished' && result && (
            <>
              <h3 className="mp-prompt">Match complete</h3>
              <p className="panel-copy">Final scores are saved for every participant. Thanks for playing.</p>
              <Standings result={result} />
              <SavedRounds result={result} />
              <button type="button" className="btn-secondary" onClick={client.loadHistory}>Refresh saved results</button>
              {client.history.length > 0 && <p className="mp-help" role="status">Saved match results loaded.</p>}
            </>
          )}
          <div className="mp-bottom-actions">
            <button type="button" className="btn-ghost" onClick={client.refresh} disabled={!connected || client.pending}>Refresh room</button>
            {connected ? <button type="button" className="btn-ghost" disabled={client.pending} onClick={() => void exit()}>Leave room</button>
              : <button type="button" className="btn-ghost" onClick={() => { client.forgetSession(); onExit() }}>Exit and keep room history</button>}
          </div>
          {!connected && <p className="mp-help">Exiting disconnects this browser. Your participant credential remains in Room history to review completed results.</p>}
        </>
      )}
      {!snapshot && client.playerId && (
        <div className="mp-recovery">
          <p className="panel-copy">{client.connectionStatus === 'offline'
            ? 'This room could not be reopened. You can still request its saved results or retry the connection.'
            : 'Recovering your saved room identity. Refreshes do not create a new player.'}</p>
          <button type="button" className="btn-secondary" onClick={client.loadHistory}>Review saved results</button>
          {client.historyNotice && <p className="mp-help" role="status">{client.historyNotice}</p>}
          {restoredResults && <><h3 className="mp-section-title">Saved match results</h3><Standings result={result} /><SavedRounds result={result} /></>}
          <button type="button" className="btn-ghost" onClick={() => { client.forgetSession(); onExit() }}>Forget room and exit</button>
          <p className="mp-help">Forgetting an active room removes your ability to rejoin its seat. Your participant credential remains in Room history for reviewing results after the match finishes.</p>
        </div>
      )}
    </section>
  )
}
