# ITI Placement Branch Compiler & Report System

A production-ready web and Android application designed for **Government ITI Placement Branches** (Skill Development & Industrial Training Department, Haryana) to compile, analyze, filter, print, and export pass-out trainee placement records from **one or multiple Excel/CSV master files**.

---

## Download the Android APK (GitHub Releases)

The latest compiled Android `.apk` is automatically built by GitHub Actions on every push to `main` / `master` and published directly to the **Releases** section:

1. Look at the **right-hand sidebar** of this GitHub repository under **Releases**.
2. Click the latest release tag (e.g., `v1.0.x`).
3. Under **Assets**, download **`ITI-Placement-Compiler-v1.0.x.apk`** (or `app-debug.apk`) and install it on your Android device.

---

## Core Features

1. **Multi-Session Excel & CSV Compiler:**
   - Supports both the **13-Column Haryana Skill Development Department Portal CSV/Excel format** (`S.No.`, `Academic Session`, `Name Of ITI`, `Name Of Trade`, `Passout Year`, `Name Of Student`, `Carrer Status`, `Stipend/Salary/Monthly Income`, `Name Of Establishment`, `Address Of Establishment`, `Contact No. Of Establishment`, `Trainee Contact No.`, `EmaiL Id/Website of Establishment`) and the **43-Column ERP Master Dump format**.
   - Upload 1 or multiple `.xlsx`, `.xls`, or `.csv` files at once via Drag-and-Drop or File Picker.
   - Automatically filters for **`PASS`** trainees and ignores `FAIL` and `DROPOUT` rows.
   - Automatically extracts the 4-digit **Admission Year** from `Academic Session` (e.g., `2022-2023` -> `2022`) or 1-Year / 2-Year trade duration rules, with per-file and global override support.

2. **Three Official Report Views:**
   - **1. PDF Style Report (Trade-wise Pages):** Generates per-trade sheets with the official dark-blue banner (`TRADE NAME | ADMISSION YR: YYYY | PASS YR: YYYY`), 6 default PDF columns, and 1-page-per-trade print formatting.
   - **2. Trade-wise Summary (18 Official Columns):** Calculates exact trainee counts and percentages (`0.00%`) across all 7 career status categories (`Apprentice`, `Worker`, `Self Employed (With loan)`, `Self Employed (Without Loan)`, `Higher Education`, `Another Course in ITI`, `Unemployed`, and `Total`) with a pinned Grand Total row.
   - **3. Combined Student Table:** Unified sortable and searchable table across all trades and sessions.

3. **100% Flexible Column Selector (`+ Add / Select Columns ✓`):**
   - Add or remove any of the **13 Haryana Dept. Portal columns** or **43 ERP columns** (`Trainee Contact No.`, `Contact No. Of Establishment`, `EmaiL Id/Website of Establishment`, `Academic Session`, `Registration No`, `Enrollment No`, etc.) in any report view and print/export them directly.

4. **One-Click Print / PDF & Multi-Sheet Excel (`.xlsx`) Export:**
   - Print in A4 Portrait (PDF Style 1-Page-Per-Trade) or A4 Landscape (18-Column Summary).
   - Export the current view or a complete 3-sheet `.xlsx` workbook.

---

## Local Development

```bash
# Install dependencies
npm install

# Start local development server on port 3000
npm run dev

# Build production web bundle
npm run build
```

---

## Repository Structure

- `/index.html` — Complete Single-File HTML5 + CSS3 + Vanilla JavaScript application.
- `/capacitor.config.json` — Capacitor Android packaging configuration (`gov.iti.hansi.placementcompiler`).
- `/.github/workflows/build-and-release.yml` — Automated GitHub Actions CI/CD pipeline that builds the web app, syncs Capacitor Android, compiles the APK with Gradle (`./gradlew assembleDebug`), and publishes it to GitHub Releases.
- `/.gitignore` — Excludes `node_modules/`, `dist/`, `build/`, `.gradle/`, local Android build outputs, and `.env` secrets while preserving Gradle wrapper files.
