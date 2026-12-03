import { expect, test, type Page } from '@playwright/test'

async function openMultiplayer(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '2D', exact: true }).click()
  await page.getByRole('button', { name: 'Multiplayer', exact: true }).click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
}

test('two isolated players finish the same timed match and refresh restores an accepted answer', async ({ browser }, testInfo) => {
  const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const guestContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const host = await hostContext.newPage()
  const guest = await guestContext.newPage()
  try {
    await Promise.all([openMultiplayer(host), openMultiplayer(guest)])
    await host.getByLabel('Display name', { exact: true }).fill('Alice')
    await host.getByRole('button', { name: 'Create room', exact: true }).click()
    await expect(host.getByTestId('room-code')).toHaveText(/^[A-Z2-9]{6}$/)
    const roomCode = (await host.getByTestId('room-code').innerText()).trim()
    await guest.getByLabel('Display name', { exact: true }).fill('Bob')
    await guest.getByLabel('Invite code', { exact: true }).fill(roomCode)
    await guest.getByRole('button', { name: 'Join room', exact: true }).click()
    await expect(host.getByRole('list', { name: 'Players in room' }).getByRole('listitem')).toHaveCount(2)
    await expect(guest.getByRole('list', { name: 'Players in room' }).getByRole('listitem')).toHaveCount(2)
    await Promise.all([
      host.getByRole('button', { name: 'Ready', exact: true }).click(),
      guest.getByRole('button', { name: 'Ready', exact: true }).click(),
    ])
    await expect(host.getByRole('button', { name: 'Start match', exact: true })).toBeEnabled()
    await host.getByRole('button', { name: 'Start match', exact: true }).click()
    await expect(host.getByTestId('multiplayer-phase')).toHaveText('round')
    await expect(guest.getByTestId('multiplayer-prompt')).toHaveText(await host.getByTestId('multiplayer-prompt').innerText())
    await Promise.all([
      host.locator('.map-shell svg').click(),
      guest.locator('.map-shell svg').click(),
    ])
    await expect(host.getByText('Answer accepted. Waiting for the round to finish.', { exact: true }).first()).toBeVisible()
    await expect(guest.getByText('Answer accepted. Waiting for the round to finish.', { exact: true }).first()).toBeVisible()
    const identityBefore = await guest.evaluate(() => JSON.parse(localStorage.getItem('meridian-multiplayer-session-v1')!).playerId as string)
    await guest.reload()
    // Refresh automatically restores Multiplayer and the same server-issued player identity.
    await expect(guest.getByText('Connected', { exact: true })).toBeVisible()
    const identityAfter = await guest.evaluate(() => JSON.parse(localStorage.getItem('meridian-multiplayer-session-v1')!).playerId as string)
    expect(identityAfter).toBe(identityBefore)
    await expect(guest.getByTestId('multiplayer-phase')).toHaveText('round')
    await expect(guest.getByText('Answer accepted. Waiting for the round to finish.', { exact: true }).first()).toBeVisible()
    await guest.getByRole('button', { name: '2D', exact: true }).click()
    await expect(host.getByTestId('multiplayer-phase')).toHaveText('round-result', { timeout: 10_000 })
    await expect(host.getByTestId('multiplayer-round')).toHaveText('Round 2 / 2', { timeout: 10_000 })
    await expect(guest.getByTestId('multiplayer-round')).toHaveText('Round 2 / 2')
    await Promise.all([host.locator('.map-shell svg').click(), guest.locator('.map-shell svg').click()])
    await expect(host.getByRole('heading', { name: 'Match complete', exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(guest.getByRole('heading', { name: 'Match complete', exact: true })).toBeVisible()
    const hostStandings = await host.getByTestId('multiplayer-standings').innerText()
    await expect.poll(() => guest.getByTestId('multiplayer-standings').innerText()).toBe(hostStandings)
    await expect(host.getByTestId('multiplayer-standings').getByRole('row')).toHaveCount(3)
    await host.getByRole('button', { name: 'Refresh saved results', exact: true }).click()
    await expect(host.getByText('Saved match results loaded.', { exact: true })).toBeVisible()
    await host.screenshot({ path: testInfo.outputPath('multiplayer-final-desktop.png') })
    await testInfo.attach('two-player-final-results', { path: testInfo.outputPath('multiplayer-final-desktop.png'), contentType: 'image/png' })
    await guest.setViewportSize({ width: 390, height: 844 })
    await expect(guest.getByRole('heading', { name: 'Match complete', exact: true })).toBeVisible()
    await guest.screenshot({ path: testInfo.outputPath('multiplayer-final-mobile.png') })
    await host.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect(host.getByRole('button', { name: 'Multiplayer', exact: true })).toBeEnabled()
    await host.getByRole('button', { name: 'Multiplayer', exact: true }).click()
    await expect(host.getByRole('button', { name: `Review ${roomCode}`, exact: true })).toBeVisible()
    await host.getByRole('button', { name: `Review ${roomCode}`, exact: true }).click()
    await host.getByText(`Results for ${roomCode}`, { exact: true }).click()
    await expect.poll(() => host.getByTestId('multiplayer-standings').innerText()).toBe(hostStandings)
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()])
  }
})
