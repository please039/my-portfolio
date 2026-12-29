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
edit, and delete projects and certificates, including their titles, type,
image links/uploads, project links, and file attachments. The public page shows
projects and certificates in separate sections. Attachments up to 25 MB are
served as downloads, not opened by the site; executable file types are blocked.
Changes are saved to `data/projects.json`; uploaded images go to `images/` and
attachments to `uploads/`.

The public portfolio is read-only. Admin changes require the password and a
same-origin session. For an internet-facing deployment, use HTTPS and configure
`PORTFOLIO_ADMIN_PASSWORD` as a private environment secret (never commit it).
