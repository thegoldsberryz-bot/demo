const state = {
  client: null,
  patient: null,
  records: []
};

const elements = {
  patientTitle: document.querySelector("#patient-title"),
  patientSummary: document.querySelector("#patient-summary"),
  loading: document.querySelector("#loading"),
  error: document.querySelector("#error"),
  empty: document.querySelector("#empty"),
  tableWrap: document.querySelector("#table-wrap"),
  tbody: document.querySelector("#immunizations"),
  refresh: document.querySelector("#refresh"),
  patientPicker: document.querySelector("#patient-picker"),
  patientSelect: document.querySelector("#patient-select"),
  fluEligibility: document.querySelector("#flu-eligibility")
};

elements.refresh.addEventListener("click", function () {
  loadImmunizations();
});

elements.patientPicker.addEventListener("submit", function (event) {
  event.preventDefault();
  loadPatientById(elements.patientSelect.value).then(loadImmunizations);
});

FHIR.oauth2.ready()
  .then(function (client) {
    state.client = client;
    return initializePatient();
  })
  .catch(function (error) {
    showError(error);
  });

async function initializePatient() {
  const queryPatient = new URLSearchParams(window.location.search).get("patient");

  if (queryPatient) {
    await loadPatientById(queryPatient);
    await loadImmunizations();
    return;
  }

  if (state.client.patient && state.client.patient.id) {
    await loadLaunchedPatient();
    await loadImmunizations();
    return;
  }

  await loadPatientPicker();
}

async function loadLaunchedPatient() {
  const patient = await state.client.patient.read();
  state.patient = patient;
  renderPatient(patient);
}

async function loadPatient() {
  if (state.client.patient && state.client.patient.id) {
    return loadLaunchedPatient();
  }

  return loadPatientById(elements.patientSelect.value);
}

async function loadPatientById(patientId) {
  if (!patientId) {
    throw new Error("Select a patient to load immunizations.");
  }

  const patient = await state.client.request(`Patient/${encodeURIComponent(patientId)}`);
  state.patient = patient;
  renderPatient(patient);
}

async function loadImmunizations() {
  setLoading(true);
  hideError();

  try {
    const patientId = state.patient && state.patient.id;
    if (!patientId) {
      await loadPatient();
    }

    const bundle = await state.client.request(
      `Immunization?patient=${encodeURIComponent(state.patient.id)}&_sort=-date&_count=100`
    );

    state.records = (bundle.entry || [])
      .map(function (entry) {
        return entry.resource;
      })
      .filter(Boolean);

    renderImmunizations(state.records);
  } catch (error) {
    showError(error);
  } finally {
    setLoading(false);
  }
}

async function loadPatientPicker() {
  setLoading(true);
  hideError();

  try {
    const bundle = await state.client.request("Patient?_count=20");
    const patients = (bundle.entry || [])
      .map(function (entry) {
        return entry.resource;
      })
      .filter(Boolean);

    if (patients.length === 0) {
      throw new Error("No patient launch context or demo patients were available.");
    }

    elements.patientPicker.hidden = false;
    elements.patientSelect.innerHTML = patients
      .map(function (patient) {
        const label = humanName(patient.name) || patient.id;
        return `<option value="${escapeHtml(patient.id)}">${escapeHtml(label)}</option>`;
      })
      .join("");

    await loadPatientById(patients[0].id);
    await loadImmunizations();
  } catch (error) {
    showError(error);
  } finally {
    setLoading(false);
  }
}

function renderPatient(patient) {
  elements.patientTitle.textContent = humanName(patient.name) || "Unnamed patient";
  renderFluEligibilityPending();

  const rows = [
    ["FHIR ID", patient.id],
    ["Birth date", patient.birthDate],
    ["Administrative sex", patient.gender],
    ["MRN", identifier(patient.identifier)]
  ];

  elements.patientSummary.innerHTML = rows
    .filter(function (row) {
      return row[1];
    })
    .map(function ([label, value]) {
      return `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
    })
    .join("");
}

function renderFluEligibilityPending() {
  elements.fluEligibility.className = "eligibility-card eligibility-card--pending";
  elements.fluEligibility.textContent = "Checking flu vaccine eligibility...";
}

function renderImmunizations(records) {
  elements.tbody.innerHTML = "";

  elements.empty.hidden = records.length > 0;
  elements.tableWrap.hidden = records.length === 0;
  renderFluEligibility(records);

  records.forEach(function (record) {
    const row = document.createElement("tr");
    row.innerHTML = [
      dateCell(record.occurrenceDateTime || record.recorded || record.occurrenceString),
      textCell(codeText(record.vaccineCode)),
      statusCell(record.status),
      textCell(doseText(record)),
      textCell(record.lotNumber || "Not recorded"),
      textCell(performerText(record.performer))
    ].join("");
    elements.tbody.appendChild(row);
  });
}

function renderFluEligibility(records) {
  const season = currentFluSeason();
  const completedFluRecords = records
    .filter(isCompletedFluVaccine)
    .map(function (record) {
      return {
        date: immunizationDate(record),
        displayDate: record.occurrenceDateTime || record.recorded || record.occurrenceString
      };
    })
    .filter(function (record) {
      return record.date;
    });

  const currentSeasonRecord = completedFluRecords.find(function (record) {
    return record.date >= season.start && record.date <= season.end;
  });

  elements.fluEligibility.className = "eligibility-card";

  if (currentSeasonRecord) {
    elements.fluEligibility.classList.add("eligibility-card--complete");
    elements.fluEligibility.innerHTML = `
      <p class="eligibility-label">Flu vaccine trigger</p>
      <strong>Up to date this flu season</strong>
      <span>Received ${escapeHtml(formatDate(currentSeasonRecord.displayDate))} for the ${escapeHtml(season.label)} season.</span>
    `;
    return;
  }

  elements.fluEligibility.classList.add("eligibility-card--due");
  elements.fluEligibility.innerHTML = `
    <p class="eligibility-label">Flu vaccine trigger</p>
    <strong>Eligible for flu vaccine</strong>
    <span>No completed influenza immunization found for the ${escapeHtml(season.label)} season.</span>
  `;
}

function dateCell(value) {
  return `<td><time>${escapeHtml(formatDate(value))}</time></td>`;
}

function textCell(value) {
  return `<td>${escapeHtml(value || "Not recorded")}</td>`;
}

function statusCell(value) {
  const normalized = value || "unknown";
  return `<td><span class="status-pill">${escapeHtml(normalized)}</span></td>`;
}

function humanName(names) {
  const name = Array.isArray(names) ? names[0] : null;
  if (!name) {
    return "";
  }

  if (name.text) {
    return name.text;
  }

  return [name.given && name.given.join(" "), name.family]
    .filter(Boolean)
    .join(" ");
}

function identifier(identifiers) {
  const items = Array.isArray(identifiers) ? identifiers : [];
  const mrn = items.find(function (item) {
    return (item.type && codeText(item.type).toLowerCase().includes("medical record")) ||
      (item.system || "").toLowerCase().includes("mrn");
  });
  return (mrn && mrn.value) || (items[0] && items[0].value) || "";
}

function codeText(codeableConcept) {
  if (!codeableConcept) {
    return "";
  }

  if (codeableConcept.text) {
    return codeableConcept.text;
  }

  const coding = Array.isArray(codeableConcept.coding) ? codeableConcept.coding[0] : null;
  return coding ? coding.display || coding.code || "" : "";
}

function isCompletedFluVaccine(record) {
  if (record.status !== "completed") {
    return false;
  }

  return isFluVaccineCode(record.vaccineCode);
}

function isFluVaccineCode(vaccineCode) {
  const fluCvxCodes = new Set([
    "15", "16", "88", "111", "123", "125", "126", "127", "128", "135",
    "140", "141", "144", "149", "150", "151", "153", "155", "158",
    "161", "166", "168", "171", "185", "186", "194", "197", "205"
  ]);

  const text = codeText(vaccineCode).toLowerCase();
  const codings = Array.isArray(vaccineCode && vaccineCode.coding)
    ? vaccineCode.coding
    : [];

  return text.includes("influenza") ||
    text.includes("flu") ||
    codings.some(function (coding) {
      return fluCvxCodes.has(String(coding.code || ""));
    });
}

function immunizationDate(record) {
  const value = record.occurrenceDateTime || record.recorded || record.occurrenceString;
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function currentFluSeason(today) {
  const now = today || new Date();
  const year = now.getFullYear();
  const seasonStartYear = now.getMonth() >= 8 ? year : year - 1;

  return {
    label: `${seasonStartYear}-${seasonStartYear + 1}`,
    start: new Date(seasonStartYear, 8, 1),
    end: new Date(seasonStartYear + 1, 7, 31, 23, 59, 59, 999)
  };
}

function doseText(record) {
  const quantity = record.doseQuantity;
  if (quantity && quantity.value) {
    return [quantity.value, quantity.unit || quantity.code].filter(Boolean).join(" ");
  }

  const route = codeText(record.route);
  const site = codeText(record.site);
  return [route, site].filter(Boolean).join(", ") || "Not recorded";
}

function performerText(performers) {
  const performer = Array.isArray(performers) ? performers[0] : null;
  const actor = performer && performer.actor;
  return actor ? actor.display || actor.reference || "Recorded" : "Not recorded";
}

function formatDate(value) {
  if (!value) {
    return "Not recorded";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
}

function setLoading(isLoading) {
  elements.loading.hidden = !isLoading;
  elements.refresh.disabled = isLoading;
}

function showError(error) {
  setLoading(false);
  elements.error.hidden = false;
  elements.error.textContent = error && error.message
    ? error.message
    : "The SMART launch or FHIR request failed.";
}

function hideError() {
  elements.error.hidden = true;
  elements.error.textContent = "";
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
