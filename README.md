> **Try the live application:** [https://youtube-note-veif.onrender.com/](https://youtube-note-veif.onrender.com/)

# NoteShelf

YouTube Notes is a learning workspace for capturing and organizing notes while watching YouTube videos or reading web pages. This is the **non-AI version** of the project: it helps you collect and revisit learning material without AI-generated answers or summaries.

**Current browser extension:** 0.1.0

## Why this application?

Useful ideas from a video or article are easy to lose: notes end up in separate documents, timestamps are forgotten, and it can be difficult to find the original source later. YouTube Notes keeps notes connected to the content they came from and gives you one place to organize and revisit them.

## How it works

The Chrome extension adds a sidebar to YouTube watch pages and supported web pages. From there, you can create and revisit notes without leaving what you are reading or watching. Notes and saved content are associated with your account and are available in the dashboard, where you can organize, search, and browse your learning library.

## Features

- **YouTube notes:** Create and manage notes connected to a video, including timestamped notes.
- **Web-page notes:** Save notes against a page URL and browse them by website and URL path.
- **Rich note content:** Keep structured content such as headings, lists, checklists, tables, code, images, links, screenshots, and page positions.
- **Standalone notes:** Capture page-free notes and organize them alongside notes from videos and web pages.
- **Pinning and search:** Pin important notes and search notes, folders, videos, and sources from the dashboard.
- **Note exports:** Download a note as HTML, PDF, or DOCX.
- **Video and page screenshots:** Insert screenshots from the current YouTube player or a captured page section into a rich note.
- **Video library:** Browse saved videos, view transcript availability, and sort or filter your collection.
- **Transcripts:** Fetch and read available YouTube transcripts, copy transcript text, and view it alongside video notes.
- **Local transcript translation:** Translate transcripts in supported recent Chrome or Edge browsers using the browser's on-device translation capability. No translation API key is required.
- **Folders and playlists:** Group notes into folders and videos into playlists.
- **Search and organization:** Find notes and videos in the dashboard and browse web notes by source.
- **Trash and recovery:** Restore deleted notes, folders, and playlists within the 30-day retention period, or permanently delete them.
- **Account management:** Sign in with email or Google through Supabase, reset or change your password, and manage your username.
- **Optional AI workspace sync:** The Notes Sync Bridge can synchronize selected notes, folders, playlists, and videos with the AI version when both installations are configured.

## Note block limits

Rich note documents and uploads use the following limits:

| Block or field | Maximum |
| --- | --- |
| Complete rich note document | 20 MB |
| API request body | 24 MB |
| Blocks in one note | 500 |
| Paragraph / equation | 5,000 characters per block |
| Heading | 500 characters |
| Bulleted / numbered list | 5,000 characters and 500 items |
| Code / command | 20,000 characters |
| URL block | 2,048 characters |
| Resource title | 500 characters |
| Resource description | 1,000 characters |
| Image URL | 2,048 characters |
| Image description / alt text | 500 characters |
| Uploaded or captured image | 5 MB, 40 MP, and 10,000 pixels per width or height |
| Supported image formats | PNG, JPEG, GIF, WebP, and BMP |
| Table | 20 rows, 12 columns, and 500 characters per cell |
| Checklist | 500 items and 500 characters per item |
| Timestamp block | Captures the video timestamp; no separate text limit |
| Page-position block | Uses the captured page position and optional caption; no separate caption limit |
| Screenshot block | Uses the image limits above |
| Note title | 500 characters |
| Source URL / source title | 2,048 / 500 characters |
| Folder name | 255 characters |

Text counters are displayed beside editable block fields. Oversized files are rejected before upload, and saving an oversized document produces a clear size-limit message. Image URLs must use public HTTP or HTTPS addresses.

## Technologies

- **Frontend and browser extension:** React, TypeScript, Vite, and Chrome Extension Manifest V3
- **Backend and API:** Python, Django, and Django REST Framework
- **Authentication:** Supabase Auth with JWT authentication
- **Database:** Supabase PostgreSQL
- **YouTube data:** `youtube-transcript-api` for captions and transcripts; `yt-dlp` for YouTube-related metadata
- **Static files and deployment:** WhiteNoise and Gunicorn

## Run locally

### Prerequisites

- Python 3.12 or newer
- Node.js compatible with Vite 8 (Node.js 20.19+ or 22.12+)
- A Supabase project with its PostgreSQL connection details and Auth configured
- Google Chrome (if you also want to load and use the browser extension)

The backend is configured to connect to Supabase PostgreSQL; it does not use a local SQLite database. You will need a reachable Supabase database for the app to run.

### 1. Configure the backend

From the project root, create a Python environment, install dependencies, and copy the backend environment template:

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `backend/.env` and set at least:

- `SECRET_KEY`: a newly generated Django secret key.
- `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, and `DB_PORT`: your Supabase PostgreSQL connection details. Use the Supabase pooler or database host and keep `DB_SSLMODE=require`.
- `SUPABASE_URL`: your Supabase project URL.

Keep database credentials and Django secrets private. Do not put them in frontend `VITE_` variables or commit your `.env` file.

### 2. Configure and build the dashboard

In a second terminal, from the project root:

```powershell
cd extension
npm ci
Copy-Item .env.example .env.local
```

Edit `extension/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` using the public client values from your Supabase project. These are used by the frontend for account sign-in; never use a Supabase service-role key here.

Build the web dashboard into the Django static files directory:

```powershell
npm run build:web
```

### 3. Apply migrations and start Django

In the backend terminal, from `backend` with the virtual environment active:

```powershell
python manage.py migrate
python manage.py runserver
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) to use the local dashboard. Create or sign in to an account through the Supabase Auth project configured above.

### 4. (Optional) Load the Chrome extension

The extension adds the sidebar to YouTube and supported web pages. In the extension terminal, create a local production build:

```powershell
npm run build
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/dist`. Set `VITE_DJANGO_API_ORIGIN` in `extension/.env.local` to your backend URL (for example, `http://localhost:8000`) before building. The dashboard web build and the Chrome extension build are separate; use `npm run build:web` for the Django-hosted dashboard and `npm run build` for the browser extension.

## Security and deployment configuration

Production HTTPS redirect and HSTS are configurable in `backend/.env`. Render deployments should set `DJANGO_ENV=production`, `SECURE_SSL_REDIRECT=true`, and `RENDER_EXTERNAL_HOSTNAME` to the public Render hostname. Django uses `X-Forwarded-Proto` for reverse-proxy HTTPS detection. HSTS starts at 1 hour and does not include subdomains or preload; increase it only after verifying HTTPS for the complete deployment domain.

CSRF trusted origins should contain only exact HTTPS origins that perform browser-mutating requests. DRF throttling is enabled for transcript retrieval, playlist bulk writes, sync bridge operations, and profile mutations. These limits are application-level protection and are not a substitute for infrastructure or CDN/WAF abuse controls.

Production deployments must set `REDIS_URL` to a shared Redis-compatible cache. Django refuses unsafe production startup without Redis, while development and test environments use a local in-memory cache. Redis throttling state is shared across Gunicorn workers.

## AI version

To explore the AI version of this project, visit [youtube_note_extension](https://github.com/Sainath8910/youtube_note_extension). It builds on the note-taking workflow with features including:

- **Retrieval-Augmented Generation (RAG):** Retrieve relevant material from your saved knowledge when answering questions.
- **Chat conversations:** Ask follow-up questions and continue conversations about your learning content.
- **Previous Context Manager:** Preserve and surface relevant context from earlier work and conversations.
