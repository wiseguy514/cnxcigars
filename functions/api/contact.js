const TYPE_LABELS = {
  private: "Private Lounge Reservation",
  b2b: "B2B Hospitality Consulting",
  other: "General Enquiry",
};

export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Invalid request body" }, 400);
  }

  const { name, entity, email, type, message, hp } = data || {};

  // Honeypot: bots fill every field, humans never see this one.
  if (hp) {
    return jsonResponse({ ok: true });
  }

  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse({ ok: false, error: "Please provide a valid name and email." }, 400);
  }

  const enquiryType = TYPE_LABELS[type] || "General Enquiry";

  // Sender details, so the team can judge and block spam sources.
  const cf = request.cf || {};
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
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
  console.log("contact-form", JSON.stringify({ ...sender, email }));
  const html = `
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
      subject: `New Enquiry: ${enquiryType} - ${name}`,
      html,
    }),
  });

  if (!resendRes.ok) {
    return jsonResponse({ ok: false, error: "Could not send enquiry, please try again." }, 502);
  }

  return jsonResponse({ ok: true });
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
