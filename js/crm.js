(function () {
  "use strict";

  var ID_HASH = "tFLClwCItqdLdDk+IXi3qzvU3Fh2Y8/JPG3sHgyy/rE=";
  var PASS_SALT = "YEvizvftoJ1JmpPvo4AIlg==";
  var PASS_HASH = "AjoOCRQC1KP3CAvxf3Q5tReHEsvhz2B8K6OYX5r3ook=";
  var VAULT_KEY = "aicine.vault.v1";
  var DEFAULT_TYPES = [
    "Brand film",
    "Product film",
    "Social series",
    "Explainer",
    "Character film",
    "Wedding film",
    "Trailer",
    "Not sure yet"
  ];

  var gate = document.getElementById("gate");
  var board = document.getElementById("board");
  var loginForm = document.getElementById("login-form");
  var loginError = document.getElementById("login-error");
  var logoutButton = document.getElementById("logout");
  var typeFilter = document.getElementById("type-filter");
  var typeCounts = document.getElementById("type-counts");
  var addForm = document.getElementById("add-form");
  var addType = document.getElementById("add-type");
  var addError = document.getElementById("add-error");
  var leadList = document.getElementById("lead-list");
  var emptyLeads = document.getElementById("empty-leads");
  var vaultTools = document.getElementById("vault-tools");
  var vaultNote = document.getElementById("vault-note");
  var typeForm = document.getElementById("type-form");
  var typeError = document.getElementById("type-error");
  var exportButton = document.getElementById("export-leads");
  var importInput = document.getElementById("import-leads");
  var leads = [];
  var leadTypes = DEFAULT_TYPES.slice();
  var statuses = ["New lead", "Contacted", "Qualified", "Negotiation", "Won", "Lost"];
  var statusMap = { "New": "New lead", "In talk": "Contacted", "Booked": "Won", "Passed": "Lost" };
  var mode = "vault";
  var vaultKey = null;
  var text = new TextEncoder();
  var textOut = new TextDecoder();

  function showError(node, message) {
    if (!node) return;
    node.hidden = !message;
    node.textContent = message || "";
  }

  function bytesToB64(bytes) {
    var bin = "";
    bytes.forEach(function (value) { bin += String.fromCharCode(value); });
    return btoa(bin);
  }

  function b64ToBytes(value) {
    var bin = atob(value);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function sameText(left, right) {
    if (left.length !== right.length) return false;
    var diff = 0;
    for (var i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
    return diff === 0;
  }

  function sha256(value) {
    return crypto.subtle.digest("SHA-256", text.encode(value)).then(function (buffer) {
      return bytesToB64(new Uint8Array(buffer));
    });
  }

  function deriveBits(password, purpose) {
    var salt = b64ToBytes(PASS_SALT);
    var tag = text.encode(purpose);
    var mixed = new Uint8Array(salt.length + tag.length);
    mixed.set(salt);
    mixed.set(tag, salt.length);
    return crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]).then(function (key) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", salt: mixed, iterations: 250000, hash: "SHA-256" }, key, 256);
    }).then(function (bits) {
      return bytesToB64(new Uint8Array(bits));
    });
  }

  function deriveAes(password) {
    var salt = b64ToBytes(PASS_SALT);
    var tag = text.encode("vault");
    var mixed = new Uint8Array(salt.length + tag.length);
    mixed.set(salt);
    mixed.set(tag, salt.length);
    return crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveKey"]).then(function (key) {
      return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: mixed, iterations: 250000, hash: "SHA-256" },
        key,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
    });
  }

  function emptyBook() {
    return { leadTypes: DEFAULT_TYPES.slice(), leads: [] };
  }

  function seal(book) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, vaultKey, text.encode(JSON.stringify(book))).then(function (cipher) {
      var packed = { v: 1, iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(cipher)) };
      localStorage.setItem(VAULT_KEY, JSON.stringify(packed));
      return packed;
    });
  }

  function openPacked(packed) {
    return crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(packed.iv) },
      vaultKey,
      b64ToBytes(packed.data)
    ).then(function (plain) {
      var book = JSON.parse(textOut.decode(plain));
      leadTypes = book.leadTypes && book.leadTypes.length ? book.leadTypes : DEFAULT_TYPES.slice();
      leads = book.leads || [];
      leads.forEach(function (lead) {
        lead.status = statusMap[lead.status] || (statuses.indexOf(lead.status) === -1 ? "New lead" : lead.status);
      });
      return book;
    });
  }

  function readStored() {
    var raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return seal(emptyBook());
    return openPacked(JSON.parse(raw)).catch(function () {
      return seal(emptyBook());
    });
  }

  function api(path, payload) {
    return fetch(path, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "Content-Type": "application/json" } : {},
      body: payload ? JSON.stringify(payload) : undefined,
      credentials: "same-origin"
    }).then(function (response) {
      var type = response.headers.get("content-type") || "";
      if (type.indexOf("application/json") === -1) throw new Error("static");
      return response.json().then(function (data) {
        if (!response.ok) throw new Error(data.error || "The studio server did not answer.");
        return data;
      });
    });
  }

  function fillTypes(types) {
    var selected = typeFilter.value || "all";
    var chosen = addType.value;
    typeFilter.innerHTML = '<option value="all">All types</option>';
    addType.innerHTML = "";
    types.forEach(function (type) {
      typeFilter.appendChild(new Option(type, type));
      addType.appendChild(new Option(type, type));
    });
    if (selected !== "all" && types.indexOf(selected) !== -1) typeFilter.value = selected;
    if (chosen && types.indexOf(chosen) !== -1) addType.value = chosen;
  }

  function saveBook() {
    return seal({ leadTypes: leadTypes, leads: leads });
  }

  function setStatus(lead, status) {
    if (statuses.indexOf(status) === -1 || lead.status === status) {
      render();
      return;
    }
    lead.status = status;
    if (mode === "server") {
      api("/api/leads/status", { id: lead.id, status: status }).then(load).catch(function (error) {
        showError(addError, error.message);
      });
      return;
    }
    saveBook().then(render).catch(function (error) {
      showError(addError, error.message);
    });
  }

  function render() {
    var selected = typeFilter.value || "all";
    var visible = leads.filter(function (lead) {
      return selected === "all" || lead.leadType === selected;
    });
    var counts = {};
    leads.forEach(function (lead) {
      counts[lead.leadType] = (counts[lead.leadType] || 0) + 1;
    });
    typeCounts.innerHTML = "";
    Object.keys(counts).forEach(function (type) {
      var chip = document.createElement("span");
      chip.textContent = type + " " + counts[type];
      typeCounts.appendChild(chip);
    });
    leadList.innerHTML = "";
    emptyLeads.hidden = visible.length !== 0;

    statuses.forEach(function (statusName) {
      var column = document.createElement("section");
      column.className = "pipeline-col";
      column.dataset.status = statusName;
      var head = document.createElement("header");
      var title = document.createElement("h2");
      title.textContent = statusName;
      var count = document.createElement("span");
      var inColumn = visible.filter(function (lead) { return (lead.status || "New lead") === statusName; });
      count.textContent = String(inColumn.length);
      head.append(title, count);
      var stack = document.createElement("div");
      stack.className = "pipeline-stack";

      column.addEventListener("dragover", function (event) {
        event.preventDefault();
        column.classList.add("is-over");
      });
      column.addEventListener("dragleave", function () {
        column.classList.remove("is-over");
      });
      column.addEventListener("drop", function (event) {
        event.preventDefault();
        column.classList.remove("is-over");
        var id = event.dataTransfer.getData("text/plain");
        var lead = leads.filter(function (item) { return item.id === id; })[0];
        if (lead) setStatus(lead, statusName);
      });

      if (!inColumn.length) {
        var vacant = document.createElement("p");
        vacant.className = "pipeline-empty";
        vacant.textContent = "Drop a lead here";
        stack.appendChild(vacant);
      }

      inColumn.forEach(function (lead) {
        var card = document.createElement("article");
        card.className = "lead-card";
        card.draggable = true;
        card.addEventListener("dragstart", function (event) {
          if (event.target.closest("select, button")) {
            event.preventDefault();
            return;
          }
          event.dataTransfer.setData("text/plain", lead.id);
          event.dataTransfer.effectAllowed = "move";
          card.classList.add("is-dragging");
        });
        card.addEventListener("dragend", function () {
          card.classList.remove("is-dragging");
        });

        var copy = document.createElement("div");
        var name = document.createElement("h3");
        name.textContent = lead.name;
        var meta = document.createElement("p");
        meta.className = "lead-meta";
        meta.textContent = lead.leadType + (lead.runtime ? " · " + lead.runtime : "");
        var email = document.createElement("p");
        email.className = "lead-email";
        email.textContent = lead.email;
        var message = document.createElement("p");
        message.className = "lead-message";
        message.textContent = lead.message;
        copy.append(name, meta, email, message);

        var actions = document.createElement("div");
        actions.className = "lead-actions";
        var status = document.createElement("select");
        status.setAttribute("aria-label", "Status for " + lead.name);
        statuses.forEach(function (name) {
          status.appendChild(new Option(name, name));
        });
        status.value = lead.status || "New lead";
        status.addEventListener("change", function () {
          setStatus(lead, status.value);
        });
        var when = document.createElement("p");
        when.className = "lead-meta";
        when.textContent = new Date(lead.createdAt).toLocaleDateString();
        var remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Delete";
        remove.addEventListener("click", function () {
          if (mode === "server") {
            api("/api/leads/delete", { id: lead.id }).then(load).catch(function (error) {
              showError(addError, error.message);
            });
            return;
          }
          leads = leads.filter(function (item) { return item.id !== lead.id; });
          saveBook().then(render).catch(function (error) {
            showError(addError, error.message);
          });
        });
        actions.append(status, when, remove);
        card.append(copy, actions);
        stack.appendChild(card);
      });

      column.append(head, stack);
      leadList.appendChild(column);
    });
  }

  function showBoard() {
    gate.hidden = true;
    board.hidden = false;
    logoutButton.hidden = false;
    var local = mode === "vault";
    vaultTools.hidden = !local;
    vaultNote.hidden = !local;
    typeForm.hidden = !local;
    fillTypes(leadTypes);
    render();
  }

  function showGate() {
    gate.hidden = false;
    board.hidden = true;
    logoutButton.hidden = true;
    vaultKey = null;
  }

  function load() {
    if (mode === "server") {
      return api("/api/leads").then(function (data) {
        leads = data.leads || [];
        leads.forEach(function (lead) {
          lead.status = statusMap[lead.status] || (statuses.indexOf(lead.status) === -1 ? "New lead" : lead.status);
        });
        statuses = data.statuses || statuses;
        leadTypes = data.leadTypes || DEFAULT_TYPES.slice();
        showBoard();
      });
    }
    return readStored().then(showBoard);
  }

  function acceptLogin(id, password) {
    return sha256(id).then(function (idHash) {
      if (!sameText(idHash, ID_HASH)) throw new Error("That login does not match.");
      return deriveBits(password, "");
    }).then(function (passHash) {
      if (!sameText(passHash, PASS_HASH)) throw new Error("That login does not match.");
      return deriveAes(password);
    }).then(function (key) {
      vaultKey = key;
      mode = "vault";
      return load();
    });
  }

  loginForm.addEventListener("submit", function (event) {
    event.preventDefault();
    showError(loginError, "");
    var id = loginForm.elements.id.value.trim();
    var password = loginForm.elements.password.value;
    var button = loginForm.querySelector("button");
    button.disabled = true;
    api("/api/login", { id: id, password: password }).then(function () {
      mode = "server";
      loginForm.elements.password.value = "";
      return load();
    }).catch(function () {
      return acceptLogin(id, password);
    }).catch(function (error) {
      showError(loginError, error.message === "static" ? "That login does not match." : error.message);
    }).then(function () {
      loginForm.elements.password.value = "";
      button.disabled = false;
    });
  });

  logoutButton.addEventListener("click", function () {
    vaultKey = null;
    leads = [];
    if (mode === "server") {
      api("/api/logout", {}).then(showGate).catch(showGate);
      return;
    }
    showGate();
  });

  typeFilter.addEventListener("change", render);

  addForm.addEventListener("submit", function (event) {
    event.preventDefault();
    showError(addError, "");
    var payload = {
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      name: addForm.elements.name.value.trim(),
      email: addForm.elements.email.value.trim(),
      leadType: addForm.elements.leadType.value,
      runtime: addForm.elements.runtime.value.trim(),
      message: addForm.elements.message.value.trim(),
      status: "New lead",
      createdAt: new Date().toISOString()
    };
    if (!payload.name || !payload.email || !payload.leadType || !payload.message) {
      showError(addError, "Name, email, lead type, and a brief are required.");
      return;
    }
    if (mode === "server") {
      api("/api/leads/studio", payload).then(function () {
        addForm.reset();
        return load();
      }).catch(function (error) {
        showError(addError, error.message);
      });
      return;
    }
    leads.unshift(payload);
    seal({ leadTypes: leadTypes, leads: leads }).then(function () {
      addForm.reset();
      render();
    }).catch(function (error) {
      showError(addError, error.message);
    });
  });

  if (typeForm) {
    typeForm.addEventListener("submit", function (event) {
      event.preventDefault();
      showError(typeError, "");
      var name = typeForm.elements.type.value.trim();
      if (!name) return;
      if (leadTypes.indexOf(name) !== -1) {
        showError(typeError, "That lead type is already in the file.");
        return;
      }
      leadTypes.push(name);
      seal({ leadTypes: leadTypes, leads: leads }).then(function () {
        typeForm.reset();
        fillTypes(leadTypes);
      }).catch(function (error) {
        leadTypes.pop();
        showError(typeError, error.message);
      });
    });
  }

  if (exportButton) {
    exportButton.addEventListener("click", function () {
      var raw = localStorage.getItem(VAULT_KEY);
      if (!raw) return;
      var blob = new Blob([raw], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "leads.json";
      link.click();
      URL.revokeObjectURL(url);
    });
  }

  if (importInput) {
    importInput.addEventListener("change", function () {
      var file = importInput.files && importInput.files[0];
      importInput.value = "";
      if (!file) return;
      file.text().then(function (raw) {
        var packed = JSON.parse(raw);
        return openPacked(packed).then(function () {
          localStorage.setItem(VAULT_KEY, JSON.stringify(packed));
          showBoard();
        });
      }).catch(function () {
        showError(addError, "That file could not be opened with this login.");
      });
    });
  }

  api("/api/session").then(function (data) {
    if (!data.ok) return;
    mode = "server";
    return load();
  }).catch(function () {});
})();
