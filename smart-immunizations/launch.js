(function () {
  const form = document.querySelector("#launch-form");
  const issuer = document.querySelector("#iss");
  const status = document.querySelector("#status");
  const quickLinks = document.querySelectorAll("[data-iss]");

  const params = new URLSearchParams(window.location.search);
  const queryIssuer = params.get("iss");

  if (queryIssuer) {
    issuer.value = queryIssuer;
    startLaunch(queryIssuer, params.get("launch"));
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    startLaunch(issuer.value.trim(), params.get("launch"));
  });

  quickLinks.forEach(function (button) {
    button.addEventListener("click", function () {
      issuer.value = button.dataset.iss;
      startLaunch(button.dataset.iss);
    });
  });

  function startLaunch(iss, launch) {
    if (!iss) {
      status.textContent = "Enter a FHIR issuer URL.";
      return;
    }

    status.textContent = "Starting SMART authorization...";

    FHIR.oauth2.authorize({
      iss,
      launch,
      clientId: "my_web_app",
      redirectUri: "dashboard.html",
      scope: "launch launch/patient patient/*.read user/Patient.read user/Immunization.read user/Appointment.read openid fhirUser"
    });
  }
})();
