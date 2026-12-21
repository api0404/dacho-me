import { appOrigin, publicOrigin as origin } from "../../shared/origins.js";
import { escapeHtml as e } from "../../shared/html.js";
import { privacyHtml, supportIntroduction } from "./public-information.js";
import type { displayPublicPage } from "./public-pages.js";
type Profile = Awaited<ReturnType<typeof displayPublicPage>>;
export const jsonScript = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
const anchor = (url: string, label: string, extra = "") =>
  `<a href="${e(url)}" rel="noopener noreferrer"${extra}>${e(label)}</a>`;

export function publicMetadata(
  title: string,
  description: string,
  pathname: string,
  indexable: boolean,
  image = "/sun.png",
  type = "website",
  siteOrigin = origin,
) {
  const meta = (key: string, value: string, property = false) =>
    `<meta ${property ? "property" : "name"}="${key}" content="${e(value)}">`;
  return [
    meta("description", description),
    meta("robots", indexable ? "index, follow" : "noindex, follow"),
    `<link rel="canonical" href="${siteOrigin}${e(pathname)}">`,
    meta("og:type", type, true),
    meta("og:site_name", "dacho.me", true),
    meta("og:title", title, true),
    meta("og:description", description, true),
    meta("og:url", siteOrigin + pathname, true),
    meta("og:image", origin + image, true),
    meta("twitter:card", "summary"),
    meta("twitter:title", title),
    meta("twitter:description", description),
    meta("twitter:image", origin + image),
  ].join("\n");
}

export function profileHtml(profile: Profile) {
  if (profile.renderedHtml) return profile.renderedHtml;
  const links = [
    ...(profile.instagram
      ? [
          {
            url: `https://www.instagram.com/${encodeURIComponent(profile.instagram)}/`,
            label: "Instagram",
            pinned: false,
          },
        ]
      : []),
    ...(profile.github
      ? [
          {
            url: `https://github.com/${encodeURIComponent(profile.github)}`,
            label: "GitHub",
            pinned: false,
          },
        ]
      : []),
    ...(profile.website &&
    !(
      profile.root &&
      /^https:\/\/(?:www\.)?dacho\.me\/?$/i.test(profile.website)
    )
      ? [{ url: profile.website, label: "Website", pinned: false }]
      : []),
    ...profile.links,
    ...(profile.introduction
      ? [{ url: "#about", label: "about", pinned: false }]
      : []),
    ...(profile.featured.length
      ? [{ url: "#projects", label: "projects", pinned: false }]
      : []),
  ];
  const image = profile.image || (profile.root ? "/sun.png" : "");
  return `<div class="public-profile-page"><main class="profile-main profile-layout">
    <div class="portrait${image && !profile.root ? " portrait-uncropped" : ""}">${image ? `<img src="${e(image)}" alt=""${!profile.image ? ' class="sun-art"' : ""}>` : `<span class="portrait-initial" aria-hidden="true">${e(profile.name.slice(0, 1).toUpperCase())}</span>`}</div>
    <div class="profile-details"><h1>${e(profile.name)}</h1>${profile.bio ? `<p class="profile-bio">${e(profile.bio)}</p>` : ""}
    ${profile.introduction ? `<p id="about" class="profile-introduction">${e(profile.introduction)}</p>` : ""}
    ${links.length || !profile.root ? `<nav class="profile-links profile-custom-links" aria-label="Profile links">${links.map((link) => anchor(link.url, link.label, link.pinned ? ' class="profile-pinned-link"' : "")).join("\n")}${!profile.root ? anchor("/", "dacho.me") : ""}</nav>` : ""}
    ${profile.featured.length ? `<section id="projects" class="profile-featured" aria-label="Featured items"><h2>${e(profile.featuredTitle || "Selected projects")}</h2><div class="profile-feature-list">${profile.featured.map((item) => `<a href="${e(item.url)}" rel="noopener noreferrer"><strong>${e(item.label)}</strong>${item.description ? `<span>${e(item.description)}</span>` : ""}</a>`).join("\n")}</div></section>` : ""}
    </div></main></div>`;
}

export function profileStructuredData(profile: Profile) {
  const url = origin + profile.path;
  if (profile.pageType && profile.pageType !== "profile") {
    const type =
      profile.pageType === "article"
        ? "Article"
        : profile.pageType === "project"
          ? "SoftwareApplication"
          : "WebPage";
    return (
      '<script type="application/ld+json">' +
      jsonScript({
        "@context": "https://schema.org",
        "@type": type,
        url,
        name: profile.name,
        description:
          profile.seoDescription || profile.bio || profile.introduction,
        ...(profile.image && { image: origin + profile.image }),
      }) +
      "</script>"
    );
  }
  const sameAs = [
    profile.instagram &&
      `https://www.instagram.com/${encodeURIComponent(profile.instagram)}/`,
    profile.github &&
      `https://github.com/${encodeURIComponent(profile.github)}`,
    profile.website,
    ...profile.links
      .filter((link) =>
        /^https:\/\/(?:www\.)?(?:github\.com|instagram\.com|linkedin\.com|mastodon\.social)\//i.test(
          link.url,
        ),
      )
      .map((link) => link.url),
  ].filter(Boolean);
  return `<script type="application/ld+json">${jsonScript({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "ProfilePage",
        "@id": url + "#profile",
        url,
        name: profile.seoTitle || profile.name,
        mainEntity: { "@id": url + "#person" },
      },
      {
        "@type": "Person",
        "@id": url + "#person",
        name: profile.name,
        url,
        description: profile.introduction || profile.bio,
        ...(profile.image && { image: origin + profile.image }),
        ...(sameAs.length && { sameAs: [...new Set(sameAs)] }),
      },
      ...(profile.root
        ? [
            {
              "@type": "WebSite",
              "@id": origin + "/#website",
              url: origin + "/",
              name: "dacho.me",
            },
          ]
        : []),
    ],
  })}</script>`;
}

export const informationPages: Record<
  string,
  { title: string; description: string; html: string }
> = {
  privacy: {
    title: "Privacy",
    description:
      "How dacho.me handles accounts, public profiles, uploaded files and connected services.",
    html: privacyHtml(appOrigin),
  },
  support: {
    title: "Support",
    description:
      "Contact dacho.me about account access, invitations or a public link.",
    html: `<section><h2>Contact support</h2><p>${supportIntroduction}</p><p>Enable JavaScript to send the support form.</p></section>`,
  },
  "sign-in": {
    title: "Sign in",
    description: "Sign in to your private dacho.me workspace.",
    html: "",
  },
  "sign-up": {
    title: "Create account",
    description: "Create your invited dacho.me account.",
    html: "",
  },
  "forgot-password": {
    title: "Reset password",
    description: "Recover access to your dacho.me account.",
    html: "",
  },
  "reset-password": {
    title: "Reset password",
    description: "Set a new password for your dacho.me account.",
    html: "",
  },
  "verify-email": {
    title: "Verify email",
    description: "Verify your dacho.me account email.",
    html: "",
  },
};

export function documentShell(
  shell: string,
  title: string,
  metadata: string,
  content: string,
  profile?: Profile,
  appEntry = false,
) {
  const header = `<header class="dacho-header"><div class="dacho-header-inner site-frame"><a class="dacho-brand" href="/">dacho.me</a><div class="dacho-header-actions"><a href="${appEntry ? origin : appOrigin}/" class="app-header-action">${appEntry ? "Website" : "Open app"}</a></div></div></header>`;
  const footer =
    '<footer class="site-footer site-frame"><a href="/privacy">Privacy</a><a href="/support">Support</a></footer>';
  return shell
    .replace(/<title>[^<]*<\/title>/i, () => `<title>${e(title)}</title>`)
    .replace(
      /<link\b[^>]*rel="icon"[^>]*>/i,
      '<link rel="icon" type="image/png" href="/favicon-sun.png">',
    )
    .replace(/<\/head>/i, () => metadata + "\n</head>")
    .replace(
      /<body[^>]*>/i,
      `<body class="public-entry${profile ? " public-profile-surface" : ""}">`,
    )
    .replace(
      /<div id="app">[\s\S]*?(?=\s*<script type="module"|\s*<\/body>)/i,
      () =>
        `<div id="app"><div class="site-layout">${header}${content}${footer}</div></div>\n${profile ? `<script id="public-profile-data" type="application/json">${jsonScript(profile)}</script>` : ""}`,
    );
}
