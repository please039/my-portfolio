# Portfolio

## Run locally

```sh
npm start
```

Open the portfolio at `http://localhost:3000`.

## Manage projects

Set an admin password (at least 12 characters) before starting the server. In
macOS Terminal, enter it without echoing it to the screen or shell history:

```sh
read -s PORTFOLIO_ADMIN_PASSWORD
export PORTFOLIO_ADMIN_PASSWORD
npm start
```

Then open `http://localhost:3000/admin` to sign in. The admin page lets you add,
edit, and delete project titles, image links/uploads, project links, and file
attachments. Attachments up to 25 MB are served as downloads, not opened by the
site; executable file types are blocked. Changes are saved to
`data/projects.json`; uploaded images go to `images/` and attachments to
`uploads/`.

The public portfolio is read-only. Admin changes require the password and a
same-origin session. For an internet-facing deployment, use HTTPS and configure
`PORTFOLIO_ADMIN_PASSWORD` as a private environment secret (never commit it).

## Deploy to Vercel

Import `https://github.com/please039/my-portfolio` as the Vercel project. Use
the `Other` framework preset, `npm run build:vercel` as the build command, and
`public` as the output directory.

If Vercel still reports that `please039/portfolio-website` cannot be found,
reconnect the project in **Settings → Git** to `please039/my-portfolio`, or
import `my-portfolio` as a new Vercel project.

Create a **private** Vercel Blob store and connect it to the project. Make sure
`BLOB_READ_WRITE_TOKEN` is available to the project for browser uploads. In the
Vercel project settings, add `PORTFOLIO_ADMIN_PASSWORD` as an environment
variable (use a strong password and do not commit it). Deploy after saving the
environment variables.

The first deployment seeds the portfolio from `data/projects.json`. Admin
changes and new uploads are then stored in Blob, so they persist between
serverless function invocations.

# my-portfolio
# portfolio
