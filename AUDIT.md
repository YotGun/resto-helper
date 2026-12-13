# Tansen audit (Dec 12, 2026)

## Status: implemented (uncommitted)

Everything below has been implemented except what you asked to leave as it is:
- **Kept as intended:** B4 (Copy Week ignores booked-off days; the red warning shows), B5 (wheel zooms the schedule), S1 (0.5 steps), S2 (no last count), S6 (order sheet), S9 (starting a count).
- **Changed per your answers:** the default pattern is stored as a PBKDF2 hash instead of plain text. Staff are deactivated, not deleted, with no restore screen; re-adding the same name restores them. Drink photos are removed entirely (so the photo performance item and "Take photo" no longer apply).
- **Not done:** sending only the changed drinks on live sync (section 8, last point). It's fine at this scale.
- **Can't check from here:** B21, whether migration 0004 deleted any old counts. Compare old exports with the data if it matters.

**Before deploying:** run `npm run db:migrate:remote`. Migration 0006 adds the drink archive flag and the weekly availability table, and drops the unused inventory tables. Migration 0007 **permanently deletes the stored drink photos**.

---

I read every file in the repo: the client, the worker, the migrations, the PWA files and the config. I made no code changes. This file is the only thing I added.

How the app is used, which sets the priorities below:
- **Drink stock:** almost always on a phone, often in a back room or cellar where the signal may be weak.
- **Schedule:** built mostly on a computer, checked and tweaked on a phone.
- **Booked off:** mostly on a phone.

Sections:
1. Bugs, worst first
2. Stock counting on a phone (the highest-value improvements)
3. Schedule
4. Booked-off calendar
5. Drink list
6. Settings
7. App-wide and PWA
8. Performance
9. Security
10. Code health
11. Suggested order of work

How sure I am of each bug:
- **Confirmed:** I traced it through the code.
- **Likely:** it depends on browser or device behaviour I could not run here.

---

## 1. Bugs

### High

**B1. Stock counts can be silently lost on a bad connection.** Confirmed.
- **Where:** `src/client/components/InventoryPage.tsx:241-246` and `:315-316`.
- **What happens:** If a save fails, `flushPending` catches the error and schedules a retry. `goBackToGrid` then calls `dirtyRef.current.clear()`, and `handleCreateDay` does the same. When the retry fires, it finds nothing to send. The counts are gone, and nothing tells the user.
- **How it happens:** Count a few drinks with weak signal, then tap **All Days** or the phone's Back button. The unsaved counts are dropped.
- **Made worse by:**
  - If a save fails, the save pill just disappears (`setSaveState("idle")`), so it looks as if the save worked (`:130-135`).
  - The local cache still holds the unsaved numbers (`setItemQuantity` writes them to `stock-session:<id>`). Reopening the day briefly shows the "right" numbers, then the server's old numbers replace them.
  - Switching tabs unmounts the page. The cleanup at `:146-158` tries to send once and never retries.
- **Fix:**
  - Never clear the unsaved changes until the server confirms the save.
  - Keep unsaved changes in `localStorage` or IndexedDB, keyed by session, and send them again on the next load or when the app comes back to the foreground.
  - Show a visible "Offline, N changes not saved yet" state.

**B2. Changing weeks briefly shows the previous week's shifts, and edits during that moment go to the wrong week.** Confirmed.
- **Where:** `src/client/components/SchedulePage.tsx:370-378`.
- **What happens:**
  - When `weekStart` changes, the "keep cache fresh" effect runs first. It still has the old week's `shifts`, and it writes them into the cache under the **new** week's key.
  - `loadSchedule(false)` then reads that cache, finds the old week's data and shows it as the new week, with no loading skeleton.
  - The real data replaces it only when the network call returns.
  - If that call fails (no signal), the wrong week stays on screen and stays cached for the rest of the session.
- **Why edits go wrong:** During that window, every visible shift still has an id from the old week. Changing or deleting one changes the **previous** week's shift.
- **Fix:** Don't write to the cache from that effect. Write to it inside the mutation handlers, and in `loadSchedule` after a successful fetch. Or skip the write while the week is changing.

**B3. Deleting an employee wipes their names from past schedules and deletes all their booked-off days.** Confirmed.
- **Where:** `SettingsPage.tsx:82-91` and `routes/employees.ts:87-93`.
- **What happens:** The only option in Settings is a hard delete.
  - The schema has `ON DELETE SET NULL` on `shifts.employee_id`, so every past shift for that person loses its name. The grid shows "Shift", and an export shows just a time.
  - `time_off` has `ON DELETE CASCADE`, so all their booked-off days are deleted.
- **What already exists:** The API already supports `active: false` (`routes/employees.ts:40-67`), and the list already hides inactive staff. The UI just never uses it.
- **Fix:**
  - Change the Settings action to **Deactivate**, and add a "Show former staff" toggle with Restore.
  - Keep hard delete behind a second confirm, or remove it.

**B4. "Copy Last Week" puts booked-off staff on the new week without warning.** Confirmed.
- **Where:** `routes/schedules.ts:284-348`.
- **What happens:**
  - The copy skips the booked-off check that `POST /shifts` and `PATCH /shifts/:id` both enforce.
  - It always returns `skipped: []`, so the "Skipped N booked-off shift(s)" message in `SchedulePage.tsx:676-682` can never appear.
  - It also copies shifts for employees who have since been deactivated.
- **Fix:**
  - Check each copied shift against `time_off` for the target week. Either skip it and report it in `skipped`, or copy it and report it as a conflict.
  - Skip employees who are no longer active.

**B5. On a desktop, scrolling the page with the mouse wheel does nothing while the pointer is over the schedule.** Confirmed.
- **Where:** `SchedulePage.tsx:249-272`.
- **What happens:** The wheel handler always calls `e.preventDefault()`.
  - On a wide monitor, `fitScale` is 1, so scrolling down can't zoom any further out. The handler returns early, but the page scroll has already been blocked.
  - The grid covers most of the screen, so you have to move the mouse to the edge to scroll.
  - Two-finger scrolling on a trackpad zooms instead of scrolling.
- **Why it matters:** The desktop is where schedules get built.
- **Fix:** Zoom only on Ctrl or Cmd + wheel (trackpad pinch already sends Ctrl + wheel). Let a plain wheel scroll the page.

### Medium

**B6. Tapping "Share" and then cancelling still downloads the file.** Confirmed.
- **Where:** `ScheduleExportModal.tsx:66-82` and `StockExportModal.tsx:233-249`.
- **What happens:** When the share sheet is dismissed, `navigator.share` rejects with an `AbortError`. The `catch` falls through to `handleDownload()`, so you get an extra unwanted image in Downloads or Photos.
- **Fix:** Fall back to download only when sharing isn't supported. Return quietly when the error is `AbortError`.

**B7. If settings fail to load at startup, the app spins forever.** Confirmed.
- **Where:** `App.tsx:76-90`.
- **What happens:** `loadSettings()` and `loadEmployees()` have no `catch`. If the first `/api/settings` call fails (a common phone situation when the app was just opened), `settings` stays `null` and the spinner never goes away. An employees failure just leaves the staff list empty.
- **Fix:** Catch the error, show "Couldn't load, Retry", and retry automatically when the app comes back to the foreground.

**B8. Many actions fail silently, with no message.** Confirmed.
- **What happens:** These handlers have `try/finally` but no `catch`. On failure the user sees nothing, and an unhandled promise rejection is logged:
  - Remove shift: `SchedulePage.tsx:633`
  - Reorder shifts: `:644-660`. The order changes on screen even if the server rejected it.
  - Copy week: `:662`
  - Clear week: `:692`
  - Every booked-off toggle, range and remove: `TimeOffPage.tsx:114-168`
  - Delete count day: `InventoryPage.tsx:329-343`
  - Delete drink, reorder drinks, delete category: `DrinksPage.tsx:211-280`
  - Delete employee and save settings: `SettingsPage.tsx:82-107`
- **Fix:** Add one small toast or snackbar component and send every failure to it.

**B9. A booked-off note carries over to the next employee.** Confirmed.
- **Where:** `TimeOffPage.tsx:28` and `:236-240`.
- **What happens:** `note` is not cleared when a different employee chip is selected. Type "Vacation" for Ben, switch to Mei, and her days get booked as "Vacation" too.
- **Fix:** Clear `note` when the selected employee changes.

**B10. Date ranges are silently cut off at 60 days.** Confirmed.
- **Where:** `TimeOffPage.tsx:128`.
- **What happens:** The client stops at 60 dates, but the server accepts 90. A longer range (for example, a summer away) is booked only partly, and nothing says so.
- **Fix:** Use the same limit on both sides, and show a message when a range is too long.

**B11. "This Month's Booked-Off Days" includes days from the next and previous months.** Confirmed.
- **Where:** `TimeOffPage.tsx:443-477`.
- **What happens:** The list (and its count) covers the whole calendar grid, which includes the greyed-out days of the neighbouring months.
- **Fix:** Filter the list to `date.startsWith("YYYY-MM")` for the month being shown.

**B12. Hours in the Week Summary break if role codes are renamed.** Confirmed.
- **Where:** `SchedulePage.tsx:101-106`.
- **What happens:** `roleGroupOf` has `S`, `TS` and `B` written into the code. Rename "S" to "Srv" in Settings and every server moves to "Others".
- **Extra problem:** Renaming a role code doesn't update the shifts that already use the old code.
- **Fix:** Add a group field (Server / Busser / Other) to each role in Settings.

**B13. The Settings page can overwrite changes made on another device.** Confirmed.
- **Where:** `SettingsPage.tsx:37-50`.
- **What happens:** The form copies the settings once, when the page opens. If someone changes settings on another phone, this page never updates. Pressing **Save Changes** then writes the old values back over theirs.
- **Also:** Any unsaved edits on the page are lost when you switch tabs, with no warning.

**B14. A highlight can get stuck after tapping a shift on a phone.** Likely.
- **Where:** `SchedulePage.tsx:801-804`.
- **What happens:** Phone browsers fire `mouseenter` when you tap. Tapping a shift name sets `hoverEmployeeId`, and `mouseleave` doesn't fire until you tap somewhere else. After the edit sheet closes, that person's shifts can stay outlined.
- **Fix:** Only set the hover highlight for a real mouse: use `onPointerEnter` and check `e.pointerType === "mouse"`.

**B15. The header and the export buttons may sit under the iPhone status bar or notch in the installed app.** Likely; check on an iPhone.
- **Where:** `index.html:5` and `:11`, `Layout.tsx:45`, and the export modals.
- **What happens:**
  - `apple-mobile-web-app-status-bar-style` is set to `black-translucent`, which lets the page draw under the status bar.
  - The sticky header has no `padding-top: env(safe-area-inset-top)`.
  - The viewport tag has no `viewport-fit=cover`. Without it, the `env(safe-area-inset-bottom)` used on the bottom tab bar works out to 0.
- **Fix:**
  - Add `viewport-fit=cover`.
  - Pad the header and the full-screen modals (schedule export, stock export) with the top inset.
  - Keep the bottom padding on the tab bar.

### Low

- **B16. Pinch-zoom on the schedule ignores where your fingers are.** Confirmed. The pinch handler (`SchedulePage.tsx:326-335`) changes the zoom but not the scroll position, so the grid jumps toward Monday. The wheel handler already does this correctly; pinch should do the same around the midpoint between the fingers.
- **B17. In development, tab history entries are pushed twice.** Confirmed, dev only. `App.tsx:117-126` calls `pushTabBack` inside a `setState` updater, and StrictMode runs updaters twice in development. Production is fine. Move the side effect out of the updater.
- **B18. A drink's "low" count includes drinks that haven't been counted yet.** Confirmed. `routes/inventory.ts:671-675` treats a missing count as 0, so a brand-new or half-done count day shows a large "N low" badge on its card. Either count only drinks that have been entered, or label it "N low / M not counted".
- **B19. Deleting a drink removes it from every past count.** Confirmed. `stock_counts` is `ON DELETE CASCADE`, so old count sheets and exports quietly lose that row. An "archive drink" flag would be safer (same idea as B3).
- **B20. A fresh clone fails `npm run typecheck`.** Confirmed. `worker-configuration.d.ts` is in `.gitignore`, but `tsconfig.worker.json` requires it. You need `npm run cf-typegen` first. Either commit the file or add that step to the README. `"types": ["node"]` is also listed without `@types/node` installed.
- **B21. Migration `0004` may have deleted stock counts when it ran.** Worth checking, not a live bug. D1 runs migrations inside a transaction, where `PRAGMA foreign_keys = OFF` does nothing. `DROP TABLE stock_sessions` then cascades into `stock_counts`. If any counts existed when 0004 ran, they were deleted. For future table rebuilds, use `PRAGMA defer_foreign_keys = on`, or copy the child rows out and back.

---

## 2. Stock counting on a phone

This is where most phone time goes, so it gives the best return.

**S1. Fewer taps per drink.**
- **Problem:** Today the only steps are ±0.5. Counting 6 bottles takes 12 taps, and typing a number means tapping a small field, waiting for the keyboard, typing and dismissing it.
- **Options:**
  - Make the big button +1 and add a smaller "½" button. Or: tap is +1, long-press is +½.
  - Tap the number to open a bottom sheet with a large keypad (0-9, ½, Clear, then Done / Next). **Next** jumps to the next drink, which lets you run down the whole list without the system keyboard.
  - Hold to repeat on + and −.

**S2. Show the last count next to each drink.**
- Show "Last: 4" under the number, with the change since then (for example "−2.5").
- This catches typos at once ("we had 12 Asahi cans yesterday and 0 today?").
- It also gives usage per drink for free.
- **Server side:** one extra `LEFT JOIN` to the most recent earlier session.

**S3. Tell "not counted yet" apart from "counted as 0".**
- Right now a drink you skipped and a drink that's really empty both show 0.
- Show progress, for example "31 / 48 counted", in the sticky header.
- Give uncounted drinks a faint style, and add a "Next uncounted" button.
- A `stock_counts` row is already created the first time a drink is touched, so having a row can mean "counted".

**S4. Keep the controls on screen while scrolling.**
- The search box, the Low filter and the category pills scroll away.
- Make the category pills (plus a small search icon) stick under the app header.
- Tapping a category should jump to that section instead of only filtering, so you can still see the whole sheet.

**S5. Compact rows.**
- Add a "Compact" toggle that hides photos and puts each drink on one line (name, SKU in small text, − qty +).
- At 48 drinks, that's about twice as many per screen.

**S6. An order sheet with order amounts.**
- The order sheet lists low drinks but not how many to order.
- Add an optional "par / order up to" level per drink, and show `order = par − on hand`, rounded up to whole bottles.
- With that, the PNG can go straight to the supplier.

**S7. Make saving trustworthy.** This goes with B1.
- Show the state all the time: "Saved", "Saving…", or a red "Offline, 3 unsaved".
- Send saves when the page is hidden (`visibilitychange`) and when it closes (`pagehide`, using `fetch(..., { keepalive: true })`).
- Keep unsaved counts on the device until the server confirms them.

**S8. Keep the screen awake while counting.**
- Use the Screen Wake Lock API (`navigator.wakeLock.request("screen")`) while a count day is open, so the phone doesn't lock between shelves.

**S9. Make starting a count one tap.**
- **New Count Day** opens a form whose date and time are already filled in with now.
- Make the main button **Start count now**. Put "Change date / time / note" behind a smaller link, or allow editing on the day screen afterwards.
- Allow editing a day's date, time and note later. There is no endpoint for this today.

**S10. Make the delete button on day cards harder to hit by accident.**
- It sits in the top-right of each card at 70% opacity on phones (`InventoryPage.tsx:536`), close to the main tap area.
- The confirm prompt helps, but consider removing it from the cards (it's already available inside the day) or putting it behind long-press.

**S11. Small extras.**
- Haptic tick on ± (`navigator.vibrate(5)`, Android only).
- Remember the last category or scroll position for each day.
- Add a "duplicate last count as a starting point" option for places that count partial inventory.

---

## 3. Schedule

### On the computer, where schedules get built

- **Zoom with Ctrl or Cmd + wheel.** See B5.
- **Undo.** Removing a shift has no confirm, which is fine, but add a 5-second "Undo" snackbar for **Remove Shift**, **Clear week** and **Copy Last Week**. A cleared week can't be recovered today.
- **Keyboard flow.** In the add-shift sheet, number keys could pick the n-th option, Enter could accept and Esc could close, so you can build a column without the mouse.
- **More information in the employee picker:**
  - This week's shifts and hours under each name, for example "3 / 18h".
  - An "AM" tag if they already work the morning when you're adding an evening shift. Today "On shift" only checks the same section.
  - The booked-off reason in the tile. Today it only shows in a hover title, which phones never show.
- **Copy from any week, not just last week.** For example, copy the "standard week" or the same week last month.
- **Drag to move or swap shifts** on desktop. Today only ↑/↓ reordering within one cell is possible.
- **Warn about missing coverage.** Optionally flag days with fewer than N servers in the evening, and similar rules.

### On the phone, for checking and tweaking

- **A day view for phones.**
  - The grid has a minimum width of 1380px. On a 390px phone, "Fit Week" is about 28% scale, so every tap target is around 3 mm.
  - Under the `md` breakpoint, show one day at a time (swipe or tabs Mon-Sun): Morning and Evening lists with large rows, an add button, and the conflict badges.
  - Keep the full grid as a "Week" toggle.
- **Things that only appear on hover are invisible on touch:**
  - The role "(+)" placeholder is `opacity-0 group-hover:opacity-100` (`SchedulePage.tsx:855`), so on a phone an empty role can't be seen.
  - The "+" in empty slots (other than the next slot) is hidden the same way.
  - Show these faintly on touch devices, or always.
- **Reorder arrows are tiny.** `p-0.5` with 12px icons is about 16px. On phones, move reordering into the edit sheet (Move up / Move down buttons), or make the arrows at least 32px.
- **The "Next Week" shortcut is hidden on phones** (`hidden sm:inline-flex`, `:944`). After moving through weeks, there's no quick way back. Show it as an icon, and label the week as "This week", "Next week" or "In 2 weeks" under the date range.
- **Text inputs for custom times** (`:1643-1667`) accept anything (for example "11.30" or "noon"), and the hours then show as "+?". Either check the format and show an inline hint, or use two small pickers (hour and minute) plus the "C" toggle.

### Export

- On phones, **Share** is what people actually use. Make it the main button and **Download** the secondary one. See B6 for the cancel problem.
- The export doesn't show conflicts. It might help to block or warn on export when a red (booked-off) conflict still exists.

---

## 4. Booked-off calendar

- **Make toggles instant.** Each tap does a save and then reloads the whole month, and the calendar is greyed out until both finish. On mobile data that's 0.5-2 seconds per tap. Update the screen at once and roll back if the save fails (see B8).
- **Show day details as a bottom sheet.** In "All Staff" mode, tapping a day puts the details card below the calendar and the month list, out of view on a phone. Use a bottom sheet (the back-button handling is already in place).
- **Warn about conflicts when booking off.** If Ben is already on the schedule for a day you book him off, say so ("Ben is on Tue evening, remove that shift?"). Today you only find out later, from the red cell on the Schedule tab.
- **Undo.** A single tap on a red day deletes the booking right away. Add an Undo snackbar.
- **Recurring unavailability.** For example "Mei: never Mondays" or "Ethan: no mornings Mon-Fri". This is common for students, and it would save a lot of repeated booking.
- **Employee chips.** 17+ chips wrap into several rows above the calendar. On phones, use one horizontally scrolling row, or a single "Booking for: [Ben ▾]" picker.

---

## 5. Drink list

- **The keyboard opens on Edit.** The name field has `autoFocus` (`DrinksPage.tsx:679`), so on a phone the keyboard covers half the sheet every time you open a drink just to change its low-stock number or photo. Auto-focus only when adding a new drink.
- **Categories can't be renamed, recoloured or reordered in the UI**, even though `PATCH /categories/:id` exists. Add an edit option to the category pills (long-press, or a pencil when one is selected).
- **Open the camera directly for photos.** Add a "Take photo" option using `capture="environment"`, next to the existing library picker.
- **Archive instead of delete.** See B19.
- **Fewer tabs.** The Drink list is set up rarely but takes a whole bottom tab. Consider moving it into Stock as a **Manage drinks** button, which leaves four tabs: Schedule, Booked Off, Stock, Settings.

---

## 6. Settings

- **Staff:** add rename (the API supports it) and deactivate / restore. See B3.
- **Saving:**
  - Edits to presets and roles need a separate **Save Changes** button at the top of the section, which is easy to forget on a phone.
  - Either save automatically (debounced), or show a sticky "Unsaved changes, Save" bar.
  - Warn before leaving with unsaved edits.
- **Check presets when they're added.** Make sure a new time preset reads as `start-end` or `start-C`, so the hours calculation and the start-time grouping in the picker work.
- **Changing the unlock pattern.** The current pattern is only checked after you've drawn the new one twice (`SettingsPage.tsx:149-168`). Check it at step 1. That needs a small "verify" endpoint, or reuse `/login`'s check without issuing a new cookie.

---

## 7. App-wide and PWA

- **Remember the last tab.** The app always opens on Schedule. Someone opening it on a phone to count stock taps Stock every time. Save `activeTab` in `localStorage`.
- **Replace `window.confirm` with in-app confirm sheets.** In an installed iOS app, the system dialog shows the site address as its title, looks out of place, and can't be styled for dangerous actions.
- **Add one toast / snackbar system** for errors (B8), undo, and "Saved".
- **Live-sync label.** "Syncing" with a grey dot actually means *disconnected*. Use "Offline" (or "Reconnecting…") so the manager knows that changes from other phones won't show up live.
- **Make the app open without a connection.** `sw.js` only passes requests through, so with no connection the app doesn't load at all.
  - At minimum, cache the app shell (HTML, JS, CSS, fonts, icons) so the app opens.
  - Pair it with the queued stock saves from B1 / S7.
- **Self-host the Inter font.** It comes from Google Fonts (`index.html:18-23`). That's an extra request before text appears, it doesn't work offline, and it sends a request to a third party on every load. `public/fonts/` already exists.
- **Zoom and readability.** `maximum-scale=1, user-scalable=no` stops people zooming text, and many labels are 10-11px. Consider allowing zoom (your own pinch handlers set `touch-action`, so they won't conflict) and using at least 16px in inputs.
- **Separator style.** Per your preference for "/" over dot separators, a few "•" bullets remain:
  - `SchedulePage.tsx:1306` ("Monday, Dec 8 • Morning")
  - `InventoryPage.tsx:497` ("• Latest")
  - `InventoryPage.tsx:596` ("• 3:45 PM")

---

## 8. Performance (mostly matters on mobile data)

- **Drink photos are re-sent with every request.**
  - `GET /api/inventory/drinks` and `GET /api/inventory/sessions/:id` both include every drink's `image_data`, a base64 image of roughly 12-25 KB each.
  - With 48 drinks that's about 0.5-1.2 MB **every time a count day opens**, and again on every live-sync refresh while counting on another phone.
  - It also fills `sessionStorage`. The comment in `cache.ts:20` already mentions quota errors.
  - **Fix:** Serve images from `GET /api/inventory/drinks/:id/image` with `Cache-Control: max-age=31536000, immutable` and a version in the URL (for example `?v=<updated_at>`). Return only `has_image` / `image_v` in the lists. Phones then download each photo once.
- **One extra database query on every API call.** `ensureSeeded()` runs before every `/api/*` request (`worker/index.ts:36-39`). Keep a module-level flag once seeding is confirmed, or run seeding only from a migration.
- **Too much data refreshes on every sync.** Each counting action from another phone triggers a full session reload on all phones. That's acceptable at this scale, but the broadcast could include the session id and drink ids so other phones patch only what changed.

---

## 9. Security

The basics are solid: PBKDF2 hashing, signed `HttpOnly` / `Secure` / `SameSite=Lax` cookies, all `/api/*` routes behind auth (including the WebSocket), parameterised SQL, and lockouts.

Things to check or tidy:
- **Default pattern in the source code.** `DEFAULT_PATTERN = "1,2,3,5,7,8,9"` (`worker/auth.ts:1`) is in the repo, which is pushed to GitHub. If the pattern was never changed in production, anyone who can read the repo can unlock the app. Confirm it has been changed, and keep the repo private.
- **Anyone can lock you out for 5 minutes.** The `__global__` counter locks *everyone* out for 5 minutes after 25 failures from any source within 30 minutes. Someone could keep you locked out on purpose. The impact is small, but you could raise the global threshold, or apply it only to unrecognised devices.
- **Turnstile code that does nothing.** `/status` always returns `turnstileRequired: false`. `TURNSTILE_SITE_KEY` in `wrangler.jsonc` and `verifyTurnstileToken` are never used, but the lock screen still loads Turnstile on that condition. Either turn it on properly or remove it.
- **No Content-Security-Policy header.** A simple CSP would block injected scripts: `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:`. Adjust it if Google Fonts stays.
- **Missing secret gives a 500.** If `SESSION_SECRET` is not set, `/login` creates a token with `undefined` as the key and fails with a 500 error. Return a clear error instead.

---

## 10. Code health

- **Unused code:**
  - `src/client/components/SchedulePreview.tsx` is never imported.
  - The tables `inventory_items` and `inventory_logs` from migration `0001` are no longer used.
  - The `skipped` handling in Copy Last Week can never run (see B4).
- **Large files.** `SchedulePage.tsx` is 1,741 lines. Moving out the zoom/pan hook, the shift editor sheet and the week summary would make the phone day view (section 3) much easier to add.
- **Repeated code.** Time-preset parsing (`parsePresetTimeMinutes`) and the "is low" check are written out in several places. Put each in one shared helper.
- **No tests.** The best candidates for a few unit tests:
  - `shiftDurationMinutes`, including the "C" closing times and Fri/Sat midnight.
  - `getMonthCalendarDays`.
  - The back-navigation stack.
  - The stock save queue, after B1 is fixed.
- **README.** Add the `npm run cf-typegen` step (B20), and note that the default pattern must be changed after the first deploy.

---

## 11. Suggested order of work

1. **B1 + S7:** make stock saves reliable (no lost counts, visible offline state).
2. **B2:** the wrong-week cache on the schedule.
3. **B3:** deactivate instead of delete for staff.
4. **B4:** Copy Last Week should respect booked-off days.
5. **B5:** wheel scroll on desktop.
6. **S1, S2, S3:** faster counting, last-count hints, counted progress.
7. **B6-B8:** the share-cancel download, the startup spinner, and a toast for errors.
8. **A phone day view** for the schedule.
9. Everything else.
