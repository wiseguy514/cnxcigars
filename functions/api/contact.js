const TYPE_LABELS = {
  private: "Private Lounge Reservation",
  b2b: "B2B Hospitality Consulting",
  other: "General Enquiry",
};

// Spam controls
const RATE_LIMIT = 3;            // enquiries allowed per IP...
const RATE_WINDOW = 60 * 60;     // ...per hour (seconds)
const MIN_FILL_MS = 3000;        // faster than this is a bot
const SPAM_WORDS = /\b(seo|backlinks?|crypto|bitcoin|casino|viagra|loan offer|guest post|rank(ing)? (your|on) google|web ?design services|whatsapp me)\b/i;

// GET /api/contact gives the page the public Turnstile site key.
export async function onRequestGet({ env }) {
  return jsonResponse({ siteKey: env.TURNSTILE_SITE_KEY || "" });
}

export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Invalid request body" }, 400);
  }

  const { name, entity, email, type, message, hp, t, ts, website, ia } = data || {};
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";

  // Blocked IPs (comma separated in the BLOCKED_IPS setting): drop quietly.
  const blocked = (env.BLOCKED_IPS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (blocked.includes(ip)) {
    console.log("contact-form blocked-ip", ip);
    return jsonResponse({ ok: true });
  }

  // Honeypot: bots fill every field, humans never see this one.
  if (hp) {
    console.log("contact-form honeypot", ip);
    return jsonResponse({ ok: true });
  }

  // Rate limit: 3 per IP per hour. Further attempts are blocked, no email sent.
  if (await overRateLimit(ip)) {
    console.log("contact-form rate-limited", ip);
    return jsonResponse({ ok: false, error: "Too many enquiries from your connection. Please try again later, or contact us on WhatsApp or LINE." }, 429);
  }

  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse({ ok: false, error: "Please provide a valid name and email." }, 400);
  }

  // Checks that mark an enquiry as possible spam. It is still delivered,
  // so a real customer is never lost.
  const reasons = [];
  const elapsed = Number(t);
  if (!elapsed) reasons.push("No page timer (sent without loading the form)");
  else if (elapsed < MIN_FILL_MS) reasons.push(`Filled in ${(elapsed / 1000).toFixed(1)}s (too fast for a person)`);

  if (env.TURNSTILE_SECRET) {
    const why = await verifyTurnstile(ts, ip, env.TURNSTILE_SECRET);
    if (why) reasons.push(`Cloudflare Turnstile: ${why}`);
  }

  // Second honeypot. Marked, not dropped, in case a browser autofills it.
  if (website) reasons.push("Filled in the hidden 'website' trap field");

  // No key press, mouse or touch on the page at all.
  if (Number(ia) === 0) reasons.push("No typing, mouse or touch on the page");

  // Email domain must be able to receive mail.
  const domain = String(email).split("@").pop().toLowerCase();
  if (!(await domainReceivesMail(domain))) reasons.push(`Email domain ${domain} cannot receive mail`);

  const text = `${name} ${entity || ""} ${message || ""}`;
  const links = (text.match(/https?:\/\/|www\./gi) || []).length;
  if (links >= 2) reasons.push(`${links} links in the message`);
  if (/[Ѐ-ӿ]/.test(text)) reasons.push("Cyrillic text");
  if (SPAM_WORDS.test(text)) reasons.push("Common spam words");
  if (/https?:\/\/|www\./i.test(name)) reasons.push("Link in the name field");

  const enquiryType = TYPE_LABELS[type] || "General Enquiry";

  // Sender details, so the team can judge and block spam sources.
  const cf = request.cf || {};
  const sender = {
    ip,
    country: cf.country || "-",
    city: [cf.city, cf.region].filter(Boolean).join(", ") || "-",
    network: cf.asOrganization ? `${cf.asOrganization} (AS${cf.asn})` : "-",
    userAgent: request.headers.get("User-Agent") || "-",
    language: request.headers.get("Accept-Language") || "-",
    page: request.headers.get("Referer") || "-",
    time: new Date().toISOString(),
  };
  console.log("contact-form", JSON.stringify({ ...sender, email, reasons }));

  const spamBlock = reasons.length
    ? `<p style="background:#fdecea;border:1px solid #e0b4b4;padding:10px;color:#8a1f11">
        <strong>Possible spam.</strong> Reasons:<br>${reasons.map(escapeHtml).join("<br>")}
      </p>`
    : "";

  const html = `
    ${spamBlock}
    <h2>New enquiry from cnxcigars.com</h2>
    <p><strong>Name:</strong> ${escapeHtml(name)}</p>
    <p><strong>Company / Property:</strong> ${escapeHtml(entity || "-")}</p>
    <p><strong>Email:</strong> ${escapeHtml(email)}</p>
    <p><strong>Enquiry Type:</strong> ${escapeHtml(enquiryType)}</p>
    <p><strong>Message:</strong><br>${escapeHtml(message || "-").replace(/\n/g, "<br>")}</p>
    <hr>
    <p style="color:#666;font-size:12px">
      <strong>Sender details (for spam checks)</strong><br>
      IP: ${escapeHtml(sender.ip)}
        (<a href="https://www.abuseipdb.com/check/${encodeURIComponent(sender.ip)}">check reputation</a>)<br>
      Location: ${escapeHtml(sender.city)}, ${escapeHtml(sender.country)}<br>
      Network: ${escapeHtml(sender.network)}<br>
      Browser: ${escapeHtml(sender.userAgent)}<br>
      Language: ${escapeHtml(sender.language)}<br>
      Sent from: ${escapeHtml(sender.page)}<br>
      Time (UTC): ${escapeHtml(sender.time)}
    </p>
  `;

  const subject = `${reasons.length ? "[Possible spam] " : ""}New Enquiry: ${enquiryType} - ${name}`;

  const resendRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "CNX Cigars Website <enquiries@cnxcigars.com>",
      to: ["info@cnxcigars.com"],
      reply_to: email,
      subject,
      html,
    }),
  });

  if (!resendRes.ok) {
    return jsonResponse({ ok: false, error: "Could not send enquiry, please try again." }, 502);
  }

  return jsonResponse({ ok: true });
}

// Counts enquiries per IP in Cloudflare's edge cache for one hour.
// The cache is per data centre, which is fine: one sender stays on one.
async function overRateLimit(ip) {
  try {
    const cache = caches.default;
    const key = new Request(`https://rate-limit.cnxcigars.internal/contact/${encodeURIComponent(ip)}`);
    const hit = await cache.match(key);
    const count = hit ? Number(await hit.text()) || 0 : 0;
    if (count >= RATE_LIMIT) return true;
    await cache.put(key, new Response(String(count + 1), {
      headers: { "Cache-Control": `max-age=${RATE_WINDOW}` },
    }));
    return false;
  } catch {
    return false; // never block real customers because the counter failed
  }
}

// DNS lookup over HTTPS: MX record, or an A record as the mail fallback.
async function domainReceivesMail(domain) {
  const ask = async (rr) => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${rr}`, {
      headers: { Accept: "application/dns-json" },
    });
    const out = await res.json();
    return out.Status === 0 && Array.isArray(out.Answer) && out.Answer.length > 0;
  };
  try {
    return (await ask("MX")) || (await ask("A"));
  } catch {
    return true; // DNS lookup failed: do not punish the sender
  }
}

// Returns "" when the visitor passed, otherwise a plain reason for the email.
async function verifyTurnstile(token, ip, secret) {
  if (!token) return "no pass from the browser (the check did not run or did not finish; often a VPN, ad-blocker or very fast submit)";
  try {
    const body = new FormData();
    body.append("secret", secret);
    body.append("response", token);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const out = await res.json();
    if (out.success === true) return "";
    return `rejected by Cloudflare (${(out["error-codes"] || []).join(", ") || "no code"})`;
  } catch {
    return ""; // Turnstile outage: do not punish the sender
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}
