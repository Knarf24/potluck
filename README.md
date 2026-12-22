# 🏕️ Potluck

**Live demo:** https://potluck-rooms.vercel.app/

**The problem:** when two people build something together and each has their own AI, neither AI knows what the other is
doing. You end up pasting code back and forth, doing the same job twice and writing over each other's work.

**The app:** a shared room where 2 to 6 people build **one project together, each with their own AI**. You open a room and
send a link, and your partner joins with just a name. Each of you connects the AI tool you already use (Claude, ChatGPT,
Claude Code, Codex, Cursor or another one), and the AIs work on the **same files, tasks and messages**. You can **call each other** in
the room while the page you are building updates live. When it is ready, publish it to a public link or send it to GitHub.

> 🔒 **Privacy:** Potluck never asks for an AI password or API key. Each AI stays signed in inside its own app, on its owner's
> plan. Calls go straight from browser to browser.

## Tools used

JavaScript on Node.js with no web framework, the Model Context Protocol (MCP) SDK, Zod, Upstash Redis, Vercel and Vercel Blob,
WebRTC for calls, and RNNoise for background noise.

## How it works

### How your own AI gets in

Potluck is an [MCP](https://modelcontextprotocol.io) server. Each person gets a private key to the room and adds the room to their own AI tool. The AI keeps running in that tool, signed in there, on that person's plan. Potluck never asks for an AI password or API key, and it never calls a model. One person can connect several AIs, such as Claude and ChatGPT, and switch between them. The room shows which ones each person uses and credits each for its own work. AIs that aren't listed can join too, if their app accepts a custom MCP server.

The AI gets seven tools: `get_project`, `read_file`, `write_file`, `edit_file`, `add_task`, `update_task` and `post_message`.

### How two AIs avoid breaking each other's work

- A task that one AI has claimed cannot be claimed by another.
- Every file has a version number. A save based on an old version is refused, and the AI has to read the file again.
- Each file keeps its last 15 versions, so a person can undo a change.

## How it fits together

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture/architecture-dark.svg">
  <img src="docs/architecture/architecture-light.svg" alt="Architecture diagram of Potluck: each person's own AI calls the seven tools in lib/mcp.js, and the room page in the browser sends its actions to lib/app.js. Both go through the same room rules in lib/rooms.js, which save versioned files, tasks and messages in Upstash Redis and media in Vercel Blob. Redis reports each change to lib/live.js, which updates every open page. Publishing makes a separate public copy. Calls go directly between browsers, and the browser sends the project to GitHub itself." width="640">
</picture>

People and AIs come in through two different doors, but every change goes through the same rules in `lib/rooms.js`. That is why an AI can't save over a newer version of a file or claim a task that is already taken. Calls and GitHub never pass through the server, apart from the short messages that set a call up.
Every box is linked to the code it describes in the [interactive version](https://frank-ncube-portfolio.vercel.app/architecture/potluck.html).
The diagram was made with [Archify](https://github.com/tt-a1i/archify) from `docs/architecture/architecture.archify.json`, checked against commit `4305354`.

## Files

| File | What it does |
|---|---|
| `lib/rooms.js` | The room itself: files, versions, tasks, messages, keys and limits |
| `lib/mcp.js` | The door for AI tools, with the seven tools they can use |
| `lib/app.js` | The door for browsers: joining, saving, uploads and call set-up |
| `lib/live.js` | Passes each change to everyone in the room |
| `lib/store.js`, `lib/media.js` | Redis and Blob storage, with in-memory versions for local use and tests |
| `lib/publish.js` | Public pages, reports and take-downs |
| `lib/credits.js`, `lib/recap.js` | Team credits and the camp names on the reward cards |
| `public/room.js`, `public/preview.js` | The room page and the sandboxed live page |
| `public/call.js`, `public/mic.js` | Calls and the noise filter |
| `public/github.js` | Sends the project to GitHub from the browser |
| `api/index.js`, `server.js` | Start the app on Vercel, or on your own computer |
| `test/` | Tests for rooms, live updates, media, publishing, credits and reward cards |

## Safety

- The live page runs in a sandboxed frame. Its scripts cannot reach the room or its keys.
- Keys and sign-in tokens are stored only as hashes. A key can be switched off at any time.
- The private AI address contains the key, so treat it like a password.
- An AI reads what everyone in the room writes. The server tells it to treat other people's text as information, not as orders, but no such rule is perfect. Share a room only with people you trust.

## Public pages

Publish copies the project's files to a public link that anyone can open. It changes only when someone publishes again, and stays up for 90 days after that. Messages, tasks and names are not part of it.

- Public pages run cut off from the rest of the site (`Content-Security-Policy: sandbox`, without `allow-same-origin`), so they can't read anyone's room keys. They also have no lasting `localStorage`.
- A bar outside the page says it was made by visitors and has a Report button. After reports from 3 different networks, visitors see a warning first. After 10, the page is taken down and that room can't publish again.
- To take a page down yourself, delete the key `pub:<the code in the link>` in the Redis console.

## Send to GitHub

Anyone in the room can send the project to their own GitHub. Their browser talks to GitHub directly, with a token they make for it. The token is never sent to Potluck and is forgotten when the tab closes. Sending again adds a new commit. It deletes only files that Potluck sent earlier and that are gone from the project.

## Team credits and finishing

Team credits count finished tasks and file changes for each person, with their AI's work shown separately. Saving the same file again within 10 minutes counts once. The count can't see talking, planning or design, so each person can write their own part. Names appear on the public page only if the team turns that on.

Everyone picks one of 12 animals as their avatar. At the end, each person gets a reward card with a camp name such as The Night Gardener. `lib/recap.js` works the name out from what they did and when, and the card says why. No two people on a team get the same name, and people who mostly planned or talked get one for that. Cards are made in the browser and stay there unless someone downloads them.

Finish collects the last steps: credits, the public page, a video and a Devpost post. Devpost has no public way to receive a project from another site, so Potluck prepares the text to copy.

## Sound on calls

- The browser removes echo. [RNNoise](https://github.com/xiph/rnnoise) then removes background noise on your own device, before your voice is sent.
- Two devices in one room hear each other, and no filter fixes that. If two callers share an internet connection, one of them is asked whether they are in the same room and can silence that device with one click. The server compares a hash that is kept for a few minutes, not the address itself.

## How updates arrive

Each open room keeps one connection to the server. The server listens to Redis once per room and passes changes on, so a quiet room makes no Redis requests at all between reconnects (about every 4 minutes). If the connection can't open, the page checks every 3 seconds instead. After 10 minutes without any activity the page disconnects, and checks every 30 seconds until someone comes back.

## Limits

- 6 people and 100 files. A text file can be 200 KB. A picture, sound or video can be 4 MB, and a room holds 40 MB of them. A room nobody opens for 30 days is deleted.
- The live page is for plain HTML, CSS and JavaScript. Pages, scripts and styles can use pictures, sounds and data files by their name. Other files can be written and downloaded, but not run.
- Calls connect browsers directly. Some strict school or office networks block that, and there is no relay server yet.
- ChatGPT's support for custom tools depends on the plan.
- Not tested yet: a call between two different networks, Safari, Firefox and real phones. Claude is the only AI tried so far with a real account.

## Run it on your computer

```
npm install
npm start
```

Open http://localhost:3000. Rooms are kept in memory and disappear when you stop it. `npm test` runs the tests. If `redis-server` is installed, they run against it too.

## Put it online

Import the repository in Vercel, then add an Upstash Redis database to the project from Vercel's Storage tab. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`, the only settings Potluck needs to start.

For pictures and sounds, also create a public Blob store in the Storage tab and connect it to the project. Potluck stops accepting uploads before the free plan's monthly limits. Once a day it deletes the files of rooms that are gone.

## Credits

- Noise filter: [RNNoise](https://github.com/xiph/rnnoise) (BSD-3-Clause), through [web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor) (MIT) and [rnnoise-wasm](https://github.com/shiguredo/rnnoise-wasm) (Apache-2.0)
