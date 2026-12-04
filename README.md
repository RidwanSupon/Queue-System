# QueueWise

A small token-based queue for a clinic or salon. Front-desk staff add walk-ins and appointments, see the queue with estimated waits, and call the next person. A separate waiting-room screen shows tokens (no names), positions and estimated waits, and lets a customer look up their own token.

- `index.html`: staff screen
- `display.html`: public waiting-room screen
- `src/queue.js`: all queue rules and the wait-time forecast (pure JS, unit tested)

## Run locally

Any static file server works, for example:

```
npx serve .
```

Tests (Node 18+):

```
npm test
```

## Deploy

It's a static site, so Vercel needs no build step: import the repo, framework preset "Other", output directory `.`.

## Queue rules in short

1. Walk-ins: first come, first served.
2. A checked-in appointment goes next once its slot is due (up to 5 min early).
3. More than 15 min late: the appointment loses its slot and joins the walk-in line by arrival time.
4. Fairness cap: a walk-in who has waited 45+ min goes before the next appointment.
5. Wait estimate: simulate the rules forward using average service time (15 min default, learned from the last 10 finished services once there are 3). Shown as a range.

All numbers are editable in Settings.

## Known limits

Data lives in the browser's localStorage. The staff screen and waiting-room screen stay in sync when they run on the same computer (for example a second monitor or TV in the waiting room). A different device sees its own copy. For a real clinic the next step is a small shared backend (for example a hosted database), which is out of scope for this prototype.

All sample names are fictional.
