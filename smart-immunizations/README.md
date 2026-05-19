# SMART Immunizations

A static SMART on FHIR R4 app that launches against a SMART-enabled FHIR
issuer, reads the selected `Patient`, queries that patient's `Immunization`
resources, displays the records in a responsive table, and triggers flu vaccine
eligibility when no completed influenza immunization is found in the current
flu season.

The launch flow now opens a clinic dashboard first. The dashboard shows the
day's scheduled patients, flu vaccine eligibility, editable flu vaccine
inventory, projected remaining stock, and a purchase warning when the office may
run low.

## Run locally

```sh
python3 -m http.server 5173
```

Then open:

```text
http://localhost:5173/launch.html
```

The launcher defaults to the SMART Health IT R4 sandbox issuer. For an EHR launch,
configure the EHR to launch:

```text
http://localhost:5173/launch.html
```

After SMART authorization, the app redirects to:

```text
http://localhost:5173/dashboard.html
```

The app vendors the browser build of `fhirclient` in `fhir-client.js`. It uses
the public SMART demo `client_id` `my_web_app` and requests:

```text
launch launch/patient patient/*.read user/Patient.read user/Immunization.read user/Appointment.read openid fhirUser
```
