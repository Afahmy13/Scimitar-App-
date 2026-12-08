/* ============================================================
 *  APP CONFIGURATION
 * ============================================================ */
window.APP_CONFIG = {
  // Production DB on Google Drive ("Anyone with the link" → Viewer).
  // Read by the GitHub Action (tools/build-data.mjs), not by the phone.
  driveLink: "https://drive.google.com/file/d/1tyKKdy6jrxnEaITtnO-N6s9bn-i-ovOi/view?usp=drive_link",

  // Well-test constants
  bblPerM3: 6.292,
  tanks: [
    { id: "swab24",  label: "Swab Tank 2 X 4",   dims: [2, 4] },
    { id: "swab255", label: "Swab Tank 2.5 X 5", dims: [2.5, 5] },
    { id: "prod",    label: "Production Tank",   dims: [] }
  ],
  author: "Eng Ahmed Gomaa"
};
