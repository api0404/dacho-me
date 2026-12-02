Public site / indexing deployment notes

- Fastify renders published profiles into the existing Vite HTML shell. Vue
  reuses its embedded public data; this does not introduce another frontend or
  expose session/account payloads. Privacy copy is shared by server and client.
- Pages edits the introduction, project heading/items, links, search title,
  description and indexing preference. Existing clients retain those fields.
- The owner's requested homepage copy is initialized once, only into empty
  fields; existing projects, links, image and tagline are preserved. Future
  edits, including clearing fields, are never reset by startup.
- Public canonical origin is https://dacho.me. Auth canonical URLs on the app
  host remain on https://app.dacho.me. Sitemap lists only published indexable
  profiles plus the intentionally public Privacy and Support pages.
- API responses, app pages, delivery and short-link responses are noindex.
  Crawling remains allowed so engines can see removal instructions.

When a release is explicitly authorized, apply the server/client package and
review/install these Nginx templates together (with backups and nginx -t):
  dacho.me.conf, app.dacho.me.conf, f.dacho.me.conf, s.dacho.me.conf,
  order.dacho.me.conf.
The release workflow does not install Nginx configuration. After the application
release, run `sudo bash infra/apply-site-config.sh` from the repository. The
script backs up all five vhosts, validates, reloads and rolls back on failure. The order template preserves the installed
service proxy and adds noindex on every response, with a crawlable robots.txt.
Other independently hosted services (authentik, netbird) were left untouched.

After deployment, request a recrawl of the homepage and previously indexed auth
and order URLs in Google Search Console; submit https://dacho.me/sitemap.xml.
Google chooses snippets and sitelinks; they cannot be forced or removed instantly.
