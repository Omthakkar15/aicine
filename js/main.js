(function () {
  "use strict";

  var header = document.getElementById("header");
  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  var year = document.getElementById("year");
  var timecode = document.querySelector("[data-timecode]");
  var heroVideo = document.querySelector(".frame-video");
  var dialogVideo = document.getElementById("dialog-video");
  var dialog = document.getElementById("work-dialog");
  var dialogStill = document.getElementById("dialog-still");
  var dialogContent = document.getElementById("dialog-content");
  var dialogClose = document.getElementById("dialog-close");
  var form = document.getElementById("brief");
  var formError = document.getElementById("form-error");
  var formStatus = document.getElementById("form-status");
  var filterStatus = document.getElementById("filter-status");
  var emptyWork = document.getElementById("empty-work");
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (year) year.textContent = String(new Date().getFullYear());

  function onScroll() {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  }

  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  function setNav(open) {
    if (!toggle || !nav) return;
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    nav.classList.toggle("is-open", open);
    document.body.classList.toggle("nav-lock", open);
  }

  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      setNav(toggle.getAttribute("aria-expanded") !== "true");
    });

    nav.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        setNav(false);
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") setNav(false);
    });
  }

  var sections = ["studio", "services", "work", "process", "contact"]
    .map(function (id) { return document.getElementById(id); })
    .filter(Boolean);

  if ("IntersectionObserver" in window && nav && sections.length) {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        nav.querySelectorAll("a[href^='#']").forEach(function (link) {
          var on = link.getAttribute("href") === "#" + entry.target.id;
          if (on) link.setAttribute("aria-current", "true");
          else link.removeAttribute("aria-current");
        });
      });
    }, { rootMargin: "-40% 0px -50% 0px", threshold: 0.01 });

    sections.forEach(function (section) { spy.observe(section); });
  }

  if (reduced && heroVideo) {
    heroVideo.removeAttribute("autoplay");
    heroVideo.pause();
  }

  if (timecode && !reduced) {
    var started = performance.now();
    function pad(n) { return String(n).padStart(2, "0"); }
    function tick(now) {
      var frames = Math.floor(((now - started) / 1000) * 24);
      var ff = frames % 24;
      var total = Math.floor(frames / 24);
      timecode.textContent = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60, ff].map(pad).join(":");
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  document.querySelectorAll("[data-count]").forEach(function (el) {
    var target = Number(el.dataset.count);
    var suffix = el.dataset.suffix || "";
    if (reduced || !("IntersectionObserver" in window)) {
      el.textContent = String(target) + suffix;
      return;
    }
    var done = false;
    var watcher = new IntersectionObserver(function (entries) {
      if (done || !entries.some(function (entry) { return entry.isIntersecting; })) return;
      done = true;
      watcher.disconnect();
      var start = performance.now();
      var duration = 1100;
      function frame(now) {
        var t = Math.min(1, (now - start) / duration);
        var eased = 1 - Math.pow(1 - t, 3);
        el.textContent = String(Math.round(target * eased)) + suffix;
        if (t < 1) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }, { threshold: 0.35 });
    watcher.observe(el);
  });

  var cards = Array.prototype.slice.call(document.querySelectorAll(".work-card"));
  var filters = Array.prototype.slice.call(document.querySelectorAll("[data-filter]"));

  function applyFilter(name) {
    var shown = 0;
    cards.forEach(function (card) {
      var match = name === "all" || card.dataset.cat === name;
      card.hidden = !match;
      if (match) shown += 1;
    });
    if (emptyWork) emptyWork.hidden = shown !== 0;
    if (filterStatus) {
      filterStatus.textContent = shown + (shown === 1 ? " film" : " films") + " in " + name;
    }
  }

  filters.forEach(function (button) {
    button.addEventListener("click", function () {
      filters.forEach(function (other) {
        var on = other === button;
        other.classList.toggle("is-active", on);
        other.setAttribute("aria-pressed", on ? "true" : "false");
      });
      applyFilter(button.dataset.filter);
    });
  });

  function stopDialogVideo() {
    if (!dialogVideo) return;
    dialogVideo.pause();
    dialogVideo.removeAttribute("src");
    dialogVideo.load();
  }

  function openWork(card) {
    if (!dialog || !dialogStill || !dialogContent) return;
    var detail = card.querySelector(".work-detail");
    if (!detail || !card.dataset.src) return;
    dialogStill.classList.toggle("is-portrait", card.dataset.ratio === "portrait");
    dialogContent.replaceChildren(detail.cloneNode(true));
    var heading = dialogContent.querySelector("h3");
    var body = dialogContent.querySelector(".work-detail");
    if (body) body.hidden = false;
    if (heading) heading.id = "dialog-title";
    if (heroVideo) heroVideo.pause();
    if (dialogVideo) {
      dialogVideo.poster = card.dataset.poster || "";
      dialogVideo.src = card.dataset.src;
      var playPromise = dialogVideo.play();
      if (playPromise && playPromise.catch) playPromise.catch(function () {});
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
  }

  cards.forEach(function (card) {
    var opener = card.querySelector(".work-open");
    if (!opener) return;
    opener.addEventListener("click", function () { openWork(card); });
  });

  if (dialog) {
    dialog.addEventListener("close", function () {
      stopDialogVideo();
      if (heroVideo && !reduced) {
        var resume = heroVideo.play();
        if (resume && resume.catch) resume.catch(function () {});
      }
    });
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) dialog.close();
    });
    dialog.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        if (nav) setNav(false);
        dialog.close();
      });
    });
  }

  if (dialogClose && dialog) {
    dialogClose.addEventListener("click", function () { dialog.close(); });
  }

  function fieldLabel(field) {
    var span = field.querySelector("span");
    return span ? span.textContent : "This field";
  }

  if (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (formStatus) formStatus.textContent = "";
      var invalid = null;
      Array.prototype.forEach.call(form.elements, function (el) {
        if (!el.name || el.type === "submit") return;
        el.removeAttribute("aria-invalid");
      });

      var named = ["name", "email", "kind", "runtime", "message"];
      for (var i = 0; i < named.length; i += 1) {
        var el = form.elements[named[i]];
        var value = (el.value || "").trim();
        var badEmail = el.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        if (!value || badEmail) {
          el.setAttribute("aria-invalid", "true");
          if (!invalid) invalid = el;
        }
      }

      if (invalid) {
        if (formError) {
          formError.hidden = false;
          formError.textContent = invalid.type === "email" && invalid.value.trim()
            ? "Enter a valid email so the brief has a return address."
            : "Add " + fieldLabel(invalid.parentElement).toLowerCase() + " before sending.";
        }
        invalid.focus();
        return;
      }

      if (formError) formError.hidden = true;
      var data = new FormData(form);
      var body = [
        "Name: " + data.get("name"),
        "Email: " + data.get("email"),
        "Project: " + data.get("kind"),
        "Runtime: " + data.get("runtime"),
        "",
        String(data.get("message") || "")
      ].join("\n");

      var mail = "mailto:?subject=" +
        encodeURIComponent("Project brief — " + data.get("kind")) +
        "&body=" + encodeURIComponent(body);

      if (formStatus) {
        formStatus.textContent = "Your email app should open with this brief. If it does not, copy the details and send them to your studio address.";
      }
      window.location.href = mail;
    });
  }
})();
