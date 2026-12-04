// Contact form spam guard: times how long the form took to fill in and,
// when a Turnstile site key is set on the server, runs Cloudflare's
// invisible human check. Read by the form's submit handler via window.cnxGuard.
(function () {
  var start = Date.now();
  var widgetId = null;

  window.cnxGuard = {
    elapsed: function () { return Date.now() - start; },
    token: function () {
      return (window.turnstile && widgetId !== null) ? (window.turnstile.getResponse(widgetId) || '') : '';
    }
  };

  var form = document.getElementById('contact-form');
  if (!form) return;

  fetch('/api/contact').then(function (r) { return r.json(); }).then(function (cfg) {
    if (!cfg || !cfg.siteKey) return;
    var box = document.createElement('div');
    box.className = 'cf-turnstile-box';
    var submit = form.querySelector('button[type="submit"]');
    (submit ? submit.parentNode : form).insertBefore(box, submit);
    window.cnxTurnstileReady = function () {
      widgetId = window.turnstile.render(box, {
        sitekey: cfg.siteKey,
        theme: 'dark',
        'refresh-expired': 'auto'
      });
    };
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=cnxTurnstileReady&render=explicit';
    s.async = true;
    document.head.appendChild(s);
  }).catch(function () {});
})();
