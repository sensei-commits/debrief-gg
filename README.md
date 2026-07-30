# Debrief GG

An Overwolf overlay for League of Legends. After a loss, a companion called
Recall opens and you can say whatever you want to it. It is not a stats tracker,
not a coach, and there is no streak to keep.

## Running it locally

Two processes. Neither needs an API key to start.

```bash
npm run server:stub   # chat relay on :8787, offline provider, costs nothing
npm run sim           # sim harness on :8080
```

Open <http://localhost:8080/> and pick a scenario. The sim drives the real
companion window with fabricated match context, so the whole conversation flow
can be worked on without League running.

To use the real model, set `DEEPSEEK_API_KEY` (copy `server/.env.example` to
`server/.env`) and run `npm run server` instead.

```bash
npm test              # 34 tests, no network, no game required
```

## Loading the app in Overwolf

**Whitelisting comes first, and it is not optional.** Overwolf will not run or
install an unpacked app from an account that has not been whitelisted, and the
failure looks like a broken install rather than a permissions problem. Getting
whitelisted means submitting an app proposal at
<https://www.overwolf.com/app-proposal-submission-form/> and waiting for their
DevRel team. Nothing below works until that comes back.

Note while filling that form in: Overwolf's own submission roadmap says they
will not approve an app that integrates neither Overwolf ads nor Overwolf
subscriptions, and that private personal-use apps are not currently approved.
That is in tension with deferring monetization (constitution §8.5). Ads are the
reversible answer — they leave the core loop free and a subscription can follow
once there is usage data.

1. Install the developers client:
   <https://download.overwolf.com/install/Download?Channel=Developers>
   (the public download is `?Channel=website`; neither is linked from the
   Overwolf homepage). An existing public install can switch channels instead:
   Settings → About → Ctrl+Shift+click the logo → channel `Developers`.
2. Overwolf Settings → About → Development Options → **Load unpacked extension**.
3. Select the `app/` directory.
4. Set the relay address in the app's home window if it is not `localhost:8787`.

The app declares `game_targeting` for LoL (`5426`) and launches minimized when
either League or the League client (`10902`) starts. `Alt+D` opens the
companion by hand at any time.

### Checking it actually connected

The home window has a **Connection check** card. It is the fastest way to tell
a working install from a silently dead one, and it needs no match:

1. Open the League client and leave it sitting on the play screen.
2. *Client events* should go from "Connecting…" to "Connected".
3. Click into a queue lobby and back out. *Client phase* should change —
   `Lobby`, `ChampSelect`, and so on. If it never leaves "Nothing yet", the
   launcher feed is not reaching the app and the post-game surface will not
   work.
4. Press **Pretend I just lost a game**. *Right now* should read "Lost —
   waiting for the post-game screen". The companion opens as soon as the client
   reports a post-game phase, or after 90 seconds regardless.

Icons are generated, not drawn:

```bash
npm run icons        # writes the two PNGs and the .ico into app/icons/
```

## How it fits together

```
Game events    (5426) ─┐
                       ├─→ background/controller.js
Launcher events (10902)┘      │  (normalises both feeds)
                              ▼
                     match-machine.js          pure reducer, unit tested
                              │  loss → park → emits OPEN_COMPANION at the lobby
                              ▼
                     companion window ──HTTP──→ relay (Railway)
                                                  │
                                    safety gate ──┤  crisis? fixed response, model never called
                                  spine selector ─┤  deterministic, zero tokens
                                     DeepSeek ────┘  writes the reply in Recall's voice
```

### Things worth knowing before changing anything

**League has no `matchOutcome` event.** Overwolf's own docs say so. Win and loss
arrive as separate `victory` / `defeat` events on the `announcer` feature, and
they fire *before* the match ends. `match-machine.js` latches the outcome when
it arrives and consumes it at match end. If the announcer event is missed the
outcome stays `null` and the companion deliberately does not open — surfacing
"that was rough" after a win is worse than staying quiet, and the home window's
manual button covers the gap.

**The match and the client are two different providers.** The game is class
`5426` and talks over `overwolf.games.events`; the League client is class
`10902` and talks over `overwolf.games.launchers.events`, with its own
`setRequiredFeatures` and its own listeners. The match feed is where the
outcome comes from, the launcher feed is where the *moment* comes from, and
`controller.js` is the only place they meet. The launcher id belongs in
`launch_events` only — `game_targeting` and `game_events` stay `[5426]`.

**A loss does not open the companion when the match ends.** It parks in
`AWAITING_LOBBY` until the launcher's `game_flow.phase` reaches a post-game
screen (`PreEndOfGame`, `EndOfGame`, or back to `Lobby`), because at match end
League is still in the foreground showing its own defeat screen. Two things
guard that: if the phase instead reaches `ChampSelect` the player has moved on
and the parked loss is dropped, and if the launcher never reports at all a
90-second fallback in `controller.js` opens the companion anyway.

**`game_exit` is not an abort.** League's game process closes when the player
leaves the end-of-game screen — that is the normal handoff to the client, so it
deliberately does *not* clear a parked loss. Treating it as a reset is the one
change that would make this feature silently never fire.

**Overwolf does not document the launcher's `onInfoUpdates` payload shape.**
It documents the nested `getInfo` form and shows a flat `{feature, key, value}`
form in the feature tables. `translateLauncherInfoUpdate` accepts both, and
both are tested, because guessing wrong fails silently.

**`gameMode` is documented as currently incorrect.** Use `queueId` from
`matchState`. That is why `gameMode` is not in `REQUIRED_FEATURES`.

**`setRequiredFeatures` fails on the first attempts** while the game boots. The
retry loop in `game-events.js` is load-bearing; without it the app silently
receives no events at all.

**The content spine is authored, not generated.** `server/src/spine/library.json`
is the reviewable technique library. The selector picks entries by rule, and the
model only writes the empathic wrapper around them. Editing the library changes
behaviour with no code change. This is deliberate: responses stay consistent and
auditable, and it keeps per-turn token cost down.

**The crisis gate is tiered.** Explicit statements bypass the model entirely and
return fixed, human-written copy. Ambient gaming hyperbole ("kms", "end me") is
*not* blocked — it is said constantly and almost always means "that was a bad
game" — and instead adds a guardrail to the prompt. See `server/src/safety.js`.

**Nothing is uploaded.** Session history lives in the player's own
`localStorage`. No database, no accounts, no hosting cost. People say the honest
version of what happened when it stays on their machine.

## Deploying the relay

Railway, root directory `server/`, start command `node src/index.js`. Set
`DEEPSEEK_API_KEY`. Then point the app at the deployed URL via the home window
or by editing `DEFAULT_API_BASE` in `app/js/shared/config.js`.

## Not done yet

- Store submission assets, and the monetization decision (deferred until there
  is usage data, per the constitution).
- The lobby flow is unit tested but has never run against a real League client.
  The launcher payload shape and the phase timing are the two things to watch
  the first time it is loaded unpacked.
