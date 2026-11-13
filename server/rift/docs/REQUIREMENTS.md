# Rift HUD requirements

## Product
Local tournament and broadcast studio consuming RiftBroadcast Companion snapshots. Operator creates tournaments (1v1 ARAM or 5v5 Summoner's Rift), names and logos, teams, players (display name, optional role, team, Riot ID, region), and a single-elimination bracket. Each series supports BO1, BO3, BO5 and optional fearless. Overlay settings are edited inside the studio.

Standalone series creation offers BO1, BO3 and BO5, initially selecting the tournament default. An explicitly selected length is stored on that series and retained when tournament settings are saved. Bracket series and older standalone series without an override retain tournament inheritance. Score thresholds, overlay labels and Fearless use the series length.

## Draft
Bottom-center, animated, blue versus yellow. 1v1: selected champion, player name, score, ARAM modifiers with source patch; in fearless BO3 or BO5 the winner cannot reuse their winning champion during that series. Losing picks are not locked. Locks reset in a new series. 5v5: splash-art pick cards and compact current-game bans. No separate Series Bans visual; retain Fearless enforcement and history. Companion champion-select integration is opt-in per active series/game with automatic LCU team + registered Riot ID mapping and an explicit manual override; manual control remains available.

## In-game
1v1 top bar: health, champion, level, summoner spells and cooldowns, series score and fearless history. Bottom scoreboard: independent compact 800px panel with champion, CS, mirrored items, Q/W/E/R ranks and cooldowns, KDA and selected runes/shards at the outer edges. No gold difference or round heading. No bottom HP/resource bars, summoners, vision score or role quests; HP/resource and summoners remain in the top bar.

5v5 top bar: team names/logos, series score distinct from game kills, towers, total gold and the actual gold difference, game clock, grubs, dragons, barons (Nashor and Baron are the same objective). Pit timers at the corners. Bottom-center scoreboard contains all ten players: health/resource, level, summoners/cooldowns, items/cooldowns, KDA, CS, death grayscale, respawn countdown and separate transient level 6/12/18 notification.

Gold example correction: 3.0k versus 2.9k means +100, not +1k.

## Visual direction
Dark broadcast panels, thin borders, cyan blue side, warm yellow red side, strong number hierarchy, understated movement. No player sidebars. Transparent 1920×1080 OBS canvas. Layout/style are owned locally so a later Figma design can replace them.

## References
- User's three attached screenshots: 1v1 draft, 1v1 top bar, 5v5 scoreboard.
- https://www.aramnerfs.com/ — retain source/patch in documentation and a modifier tooltip; no site label in broadcast output. Do not imply its data matches a newer game patch.
- https://github.com/SolitudeRA/LoL-Esports-Broadcasting-Guide/blob/main/assets/stream_ui.png — scoreboard reference; URL could not be retrieved during initial implementation. Scoreboard dimensions remain configurable.

## Verified protocol
Inspected read-only in the installed Companion `resources/app.asar`, `out/main/index.cjs`, functions `toPlayerView`, snapshot construction and `startGamesenseForwarder`.

`Authorization: ApiKey <key>`, schema `riftbroadcast/snapshot@1`.
`game: {time, clock, state, patch, mode}`; `teams.blue/red: {teamId,kills,gold,turretsDestroyed,voidgrubs,heralds,barons,players}`.
Player: `{summoner,champion,level,alive,respawnIn,vitals:{hp,maxHp,resource:{type,current,max}},scoreline:{kills,deaths,assists,cs,currentGold,totalGold},spells:[{slot,name,readyAt,maxCooldown}],items:[{id,slot,count,displayName,readyAt}],runes:[...]}`.
Objectives: `dragon/baron: {alive,nextSpawnAt,inSeconds,...}`, dragon counts/types in `objectives.dragon.taken.blue/red`.
Cooldowns use game time, never wall-clock epoch. Live clock is driven by received snapshots so pauses and seeks remain faithful.

## September 23 broadcast revision
- Keep the 5v5 topboard footprint, place it flush to the top, remove SERIES WINS, enlarge series score/format/clock/advantage.
- Objective icons with counts; taken dragons use elemental icons. Companion can pad raw types with the current pit element. The HUD verifies elemental buffs (start/end at current game time) or dated DragonKill events, ignores preview/preload buffs, and suppresses all taken dragons before CLASSIC's first spawn at 300 seconds. Never carry history across backward seeks.
- Larger mirrored pit timers; shorter player HP/resource bars, larger KDA/CS, items and summoners. Blue inventory/summoner ordering mirrors red; icons and digits stay upright.
- 5v5 circular ultimate beside the name, grayscale cooldown, separate from level-up marker: blue ultimate then name; red name then ultimate.
- 1v1 uses vertical primary/secondary rune trees and Q/W/E/R icons, learned ranks and game-time cooldowns. Missing telemetry stays unknown.
- Read-only captured-fixture servers use separate ports and cannot overwrite operator state or accept live ingest.
- Latest scoreboard reference: 5v5 inventories on the outer edges, vertically stacked summoners beside portraits, names and bars between portraits and the center, stacked CS then KDA nearest the central gold column. Mirror the two teams. Preserve the separate 1v1 layout.
- Dragon pit timer uses the element in `objectives.dragon.type` for its icon and label; never derive it from a team's taken dragons. Demo supplies an explicit Ocean type; unknown live type remains unknown.
- Entire blue inventory mirrors red: trinket at the left edge for blue, right edge for red. Vision score rounded to the nearest integer is a number directly above it (October 9 correction, verified against the game scoreboard). Keystone above quest in a vertical column beside summoners, mirrored between sides. Identify the keystone from the first tier of a rune tree, not simply the first supplied rune.
- 5v5 shows exactly one slot below the keystone: actual Data Dragon quest/reward artwork or the explicit quest.rewardSlot item/TP. Mid/jungle without a separate rewardSlot retain quest reward artwork; known Smite scriptName selects the jungle pet variant. No role-symbol icons. Dim until confirmed complete. 1v1 has no quest slot, including unknown placeholders. Level badges mirror: blue bottom-right, red bottom-left (scoreboard and duel topbar).
- Role/progress remain in the tooltip only; `quest.rewardSlot` supplies reward content/itemId/readyAt/charges. Completion never follows inferred progress. Bounty above the name is the positive `scoreline.shutdown` amount, with zero hidden and missing data unknown. Right team title aligns flush to the right of its text column.

## September 24 follow-up
- Baron pit timer on the left, elemental dragon timer on the right, with inward-facing mirrored icons.
- Individual gold advantage uses totalGold and the leading player’s side color, including after side swaps; missing totals remain unknown.
- Fully opaque sponsor block at bottom-left during the ingame scene in both modes. Studio controls visibility, PNG/JPEG/WebP upload or HTTP(S) image URL, removal, width (160–480) and height (90–400); default 360×240 on the 1920×1080 canvas. Logo transparency must never reveal the camera beneath.

- Verified 35:21 LIVE regression: aggregate blue dragon count=1 contradicts gameplay buffs Infernal×1 + Hextech×2 on all five players. Prefer time-valid dragonbuff* stacks per element; SRX_DragonBuff* is fallback only (Hextech marker remains 1). Never truncate validated buff/event evidence to a lower aggregate count. Raw payloads remain unchanged; retain first-spawn, expiry and backward-seek protections.

- Duel scoreboard: no small ultimate beside the name; retain R in Q/W/E/R. Stack name/statistics above inventory beside the portrait, mirror sides. Sponsor content has 20px vertical / 24px horizontal padding without changing the opaque outer footprint.

- Grub recovery is version/mode bounded: CLASSIC internal patch >=15.9, active time-valid SRT_2024_Horde_Summoner implies three grubs; DoT alone is not a reliable stack count. Preserve raw telemetry. Riot reference: https://www.leagueoflegends.com/en-au/news/game-updates/patch-25-09-notes/
- Summoner art: exact scriptName for first/final Smite upgrades (CommunityDragon), S12_SummonerTeleportUpgrade uses local Unleashed TP artwork; keep original cooldowns. Unknown script names remain unknown.

- Herald is removed from the team strip; inventory telemetry remains intact. October 9 supersedes the hidden pit timer: show Herald's countdown/alive state in the left pit from objective telemetry, without inventing missing spawn times.
- Companion 2.10.0 supports ChampSelect over `/eventbus` and spectator time sync over `/ingame-sync`; inspection and integration gaps are documented in COMPANION-CONNECTIONS.md. The authenticated /eventbus receiver is implemented; /ingame-sync remains unimplemented.

## September 27 champion select
- /eventbus accepts bounded authenticated Companion lcu-champ-select events; single producer, origin check, ping/pong health, no key logging. Other modules do not modify the draft.
- Separate transient draft feed: explicit side mapping, hover/locked states, bans/pending bans, phase/countdown, unknown IDs and missing enemy data remain unknown. No Gamesense inference.
- Manual binding resets after source/series/game/side changes and server restart. Auto preference persists, while new series/games/source and server restart clear incoming data. Manual scene control and reset remain required because Companion suppresses Delete. On disconnect, the clock freezes and the last draft is labelled stale.
- Saving or recording a result requires complete confirmed known picks, validated by existing Fearless rules and persisted atomically. Receiving packets never records a result. Verified automatic side changes persist swapped participants atomically.
- Synthetic protocol tests cover 5v5 and 1v1; real lobby validation remains pending.

## Automatic sides and current roles
- LCU player team 1/100 maps to blue, 2/200 to red. team=2 was observed in a live spectator packet and confirmed as red by the operator. myTeam/theirTeam are not map sides. Missing/conflicting team fields stay unresolved.
- Match both sides against exact full Riot IDs in registered rosters. At least one anchor per side is required, all matched players must agree on a single distinct participant of the active series. Do not use display names, partial Riot IDs or a majority to suppress contradictory matches. Unknown teams show unknown names and score; block result capture until resolved or manually overridden.
- Atomic participant swaps preserve identity-based history and update all HUD panels. Auto stays enabled across games; do not reuse the old packet after a game/series/source change.
- Current assignedPosition/position/role/quest.role precede profile roles. In a five-player team, place unique current roles first, then non-conflicting profile fallbacks, then remaining players in source order in free slots. No inference from map position/champion. Draft names match player identities after sorting/trades, never a roster index.

## Splash draft revision
- Match the supplied tall-card reference: five base-skin loading artworks per team, compact ban icons above, central teams/logos/series score/phase clock. 1v1 uses wide splash artwork and readable ARAM modifiers below.
- Fixed draft role icons/labels in source-slot order: TOP, JUNGLE, MID, ADC, SUPPORT. Do not reorder draft players using assignedPosition or saved roles. Ingame role-based ordering is unchanged. Names remain identity-matched.
- No Series Bans grid in the draft design; preserve domain Fearless enforcement, series history and ingame locks. Missing/hidden telemetry remains unknown. All artwork cached locally from Riot Data Dragon, base skin only.
- In a 1v1 Fearless BO3 or BO5, show each player's winner locks in their existing draft ban strip and omit locked champions from that player's manual pick suggestions. The server rejects locked picks even if entered directly. A started 1v1 BO3 or BO5 can enable Fearless when its recorded and saved picks comply with the rule.

## October 3 solo revision (supersedes earlier duel lower-panel layouts)
- Register participants per tournament: teams in 5v5, individual players in 1v1. Player team assignment is optional. Series and bracket creation validate registration on the server; participants used by a series cannot be unregistered or deleted.
- New solo series use player IDs as participant identity (legacy `teamIds` field). Old team-backed solo series keep their original IDs, scores, bracket links and Fearless history. Never guess a solo identity from a multi-player roster; unresolved names remain PLAYER TBD. Auto side matching supports exact full Riot IDs for both representations.
- 1v1 draft shows player names and splash artwork without team logos; hide the ARAMNERFS website caption. Keep ARAM modifiers and cached patch metadata.
- Compact lower scoreboard follows the supplied item/CS/skill/rune arrangement, mirrors inventory and rune placement, and displays only selected runes. Remove gold difference and round title. Keep the upper ingame panel layout unchanged.
- Studio, overlay, tooltips and application error messages are English; do not translate user-supplied names or tournament titles.

## November 3 rune layout
- Duel runes follow the supplied diagram: large keystone above three primary minor runes arranged two plus one centered; secondary path emblem above its two selected runes; three stat shard icons below the secondary runes. Both players use the same left-to-right rune arrangement, without mirroring inside the rune block. This applies only to 1v1.
- Stat shards use original Riot StatMods PNG artwork cached locally, with tooltips. Preserve repeated shard IDs so two identical selections remain two visible icons.
- Duel stat shards have no frame/background. Hide the repeated champion level in the lower duel scoreboard; retain the upper level.
- Duel abilities show current/max charges only when Riot maxammo metadata declares ammunition and Companion supplies a valid count. Remaining charges keep the ability visually available during cooldown. Numbered recasts matching the base script ID (e.g. AatroxQ2/Q3), or explicit recastStage, show a cast ordinal separately. Unknown/unnumbered special recasts are not guessed, and raw charges on ordinary spells are not interpreted as ammunition. Cooldown follows each received current spell state.

## Automatic Data Dragon cache
- The production server checks Riot versions at startup and every six hours in the background. Download changed versions into a separate cache directory, validate referenced images, and publish manifests only after all downloads succeed. Network/download failures preserve the active cache. Tests and fixture servers do not initiate network updates.
- Existing browser sources require a reload to load refreshed catalogs. `npm run assets:check` checks on demand; `npm run assets:sync` forces a full refresh. No tournament/operator state is changed by asset refreshes.
- Charge counts additionally require the current scriptName to match the Riot ability ID. The observed 16.21 ARAM reader sends blank scriptName and zero charges for every slot; those zeros are not accepted as confirmed ammunition. Hide the charge badge in that case and retain the source cooldown; do not reconstruct charges from cast timing.

## Dynamic duel spells and resource colors
- In 1v1, exact scriptName (case-insensitive) selects the icon from a locally cached index generated from CommunityDragon SpellObject exports, including mScriptName/ObjectName aliases and mSpell.mImgIconName. No per-champion form/recast exceptions. Missing/unknown scriptName retains the base DDragon slot icon; this does not prove the current form. An explicit iconIndex can select alternate icons for the same Spell ID. This revision does not change the 5v5 layout or resource rendering.
- Telemetry resource.type takes precedence; when it is unknown, use the champion's Data Dragon resource category, identified in the tooltip as a base-resource fallback. Unknown category is neutral gray, never automatically mana. Provide distinct palette entries for mana, energy, fury, rage, heat, grit, flow, shield, ferocity, courage, blood well and crimson rush; none has no bar. Palette is category-based, not a claim to reproduce every champion's threshold-dependent in-game color change.
- `npm run assets:variants` rebuilds the spell icon index for the cached patch; full automatic asset updates include it. Companion installation stays untouched. Actual 16.21 live Elise packets inspected here have empty scriptName and resource.type=unknown; live form switching still requires Companion to supply that identity.

## Ingame branding
- Ingame hides tournament branding in both modes. Draft retains it.

## Full-roster static audit
- scripts/audit-champion-spells.js inspects all 173 cached champions at 16.21.1, including base slot families, unlinked SpellObjects, icon arrays and BuffData. Reproducible report: artifacts/spell-audit/16.21.json. This is static inspection, not a claim of testing 173 champions in game; internal missiles/debuffs are not automatically treated as player recasts.
- Spell variant cache format 2 retains all valid mImgIconName entries (1249 unique local icons), not only index 0. Internal selectors such as YoneE@1 refer to an exported icon index, not a fabricated live Spell ID. An explicit telemetry iconIndex, if a producer supplies it, has priority. Current Companion packets inspected here do not supply it. Never derive the icon index from charges.
- In 1v1, a recognized live spell ID takes precedence. Without it, time-valid positive buff markers can select spell art for Jayce, Elise, Nidalee, Gnar, Rek’Sai, Shyvana, Kayn, Yunara, Quinn, Rell and Swain. JayceIsMelee takes precedence over Jayce's attack markers. Otherwise the newest matching marker wins and equally recent conflicting markers are unresolved. Viego’s possession marker hides unresolved Q/W/E art until a recognized ID arrives. Only Jayce’s form changes have been confirmed against captured Gamesense data. This fallback does not infer cooldowns or charges.
