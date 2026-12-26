/* Roda antes da página aparecer (26/12/2026). Pequeno de propósito.
   1) http → https; 2) quem já tem conta aberta, ou chegou por link de login/cadastro/convite, vê "Carregando" em vez da
   página inicial piscando; 3) carrega as fontes sem segurar a primeira tela. */
(function () {
  if (location.protocol === "http:" && /(^|\.)vitrinecorretores\.com\.br$/.test(location.hostname)) {
    location.replace("https://" + location.host + location.pathname + location.search + location.hash); return;
  }
  // volta do Instagram: guarda o código por alguns minutos e limpa o endereço; o app confere se quem começou é quem termina
  var hashIg = /(?:^#|&)ig_code=/.test(location.hash);
  if (hashIg) {
    try {
      var ig = new URLSearchParams(location.hash.slice(1));
      sessionStorage.setItem("vitrine-ig-volta", JSON.stringify({ code: ig.get("ig_code"), state: ig.get("ig_state"), t: Date.now() }));
      history.replaceState(null, "", location.pathname + location.search);
    } catch (e) { }
  }
  var app = false;
  try { app = !!localStorage.getItem("vitrine-session"); } catch (e) { }
  // o criador de vídeos (o arquivo mais pesado) só é baixado por quem está com a conta aberta; ver carregarVideo no app.js
  window.VITRINE_VIDEO = "video.js?v=20261216-cdn";
  if (app) { var pv = document.createElement("link"); pv.rel = "preload"; pv.as = "script"; pv.href = window.VITRINE_VIDEO; document.head.appendChild(pv); }
  if (app || hashIg || /access_token=|error_code=|type=recovery|entrar|login|teste|cadastro/.test(location.hash) || /[?&](convite|instagram)=/.test(location.search)) document.documentElement.classList.add("vai-app");
  var l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&family=Bricolage+Grotesque:opsz,wght@12..96,700..800&family=Plus+Jakarta+Sans:wght@500;700&family=Anton&family=Playfair+Display:wght@700;800&family=Poppins:wght@500;800&family=Unbounded:wght@600;700&display=swap";
  document.head.appendChild(l);
})();
