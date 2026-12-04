// Send every other domain for this site to cnxcigars.com (same path), so
// visitors, Google and the Turnstile check all see one address.
const MAIN = "cnxcigars.com";
const REDIRECT_HOSTS = new Set([
  "www.cnxcigars.com",
  "chiangmaicigars.com",
  "www.chiangmaicigars.com",
  "cigarschiangmai.com",
  "www.cigarschiangmai.com",
  "cigarscnx.com",
  "www.cigarscnx.com",
  "cnxcigars.pages.dev",
]);

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (REDIRECT_HOSTS.has(url.hostname)) {
    url.hostname = MAIN;
    url.protocol = "https:";
    url.port = "";
    return Response.redirect(url.toString(), 301);
  }
  return next();
}
