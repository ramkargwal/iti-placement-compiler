# ITI Placement Branch Compiler & Report System

A production-ready web application built for **Government ITI Placement Branches** (Skill Development & Industrial Training Department, Haryana) to compile, analyze, filter, print, and export pass-out student placement data from **one or multiple Excel/CSV master files**.

---

## Key Features

### 1. Multi-Session Excel & CSV Master Compiler
- **Dual-Format Support:** Seamlessly parses both the **13-Column Haryana Skill Development Department Portal CSV/Excel format** (`S.No.`, `Academic Session`, `Name Of ITI`, `Name Of Trade`, `Passout Year`, `Name Of Student`, `Carrer Status`, `Stipend/Salary/Monthly Income`, `Name Of Establishment`, `Address Of Establishment`, `Contact No. Of Establishment`, `Trainee Contact No.`, `EmaiL Id/Website of Establishment`) and the **43-Column ERP Master Dump format**.
- **Multi-File Drag-and-Drop:** Upload one or multiple `.xlsx`, `.xls`, or `.csv` files across multiple academic sessions at once, remove individual files, or merge additional files on the fly.
- **Strict `PASS`-Only Filtering:** Automatically keeps only `PASS` trainees and completely ignores `FAIL` and `DROPOUT` rows from all counts, percentages, KPIs, and reports.
- **Smart Admission Year Detection & Override:** Automatically extracts the 4-digit **Admission Year** from `Academic Session` (e.g., `2022-2023` -> `2022`) or 1-Year / 2-Year ITI trade rules, with inline per-file and global override inputs.
- **Data Sanitization:** Automatically cleans `"null"` / `"N/A"` placeholders and formats floating-point contact numbers (e.g., `9812732160.0`) into clean 10-digit strings.

### 2. Three Official Report Views
1. **PDF Style Report (Trade-wise Pages):**
   - Groups trainees by `(Admission Year, Name Of Trade)` with the official dark-blue banner (`TRADE NAME | ADMISSION YR: YYYY | PASS YR: YYYY`).
   - Displays the 6 official PDF columns by default (`S. No.`, `Name Of Student`, `Career Status`, `Monthly Income`, `Name Of Establishment`, `Address Of Establishment`).
   - Supports 1-Page-Per-Trade print pagination (`page-break-after: always`) and `"1 of 1"` page footers matching the official department PDF report.
2. **Trade-wise Placement Summary Report (18 Official Columns):**
   - Aggregates trainee counts and exact percentages (`0.00%`) across all 7 standardized placement categories:
     - `Apprentice`
     - `Worker`
     - `Self Employed (With loan)`
     - `Self Employed (Without Loan)`
     - `Higher Education`
     - `Another Course in ITI`
     - `Unemployed`
   - Includes a pinned **Grand Total** footer row and optional executive analytics columns (`Total Engaged`, `Engaged%`, `Job + Apprentice`, `Avg / Min / Max Salary`).
3. **Combined Student-wise Placement & Follow-up Table:**
   - Unified, sortable, and searchable table across all trades and sessions.

### 3. 100% Flexible Column Selector (`+ Add / Select Columns ✓`)
- Interactive searchable dropdown menu allowing you to toggle any of the **13 Haryana Department Portal columns** or **43 ERP columns** (`Trainee Contact No.`, `Contact No. Of Establishment`, `EmaiL Id/Website of Establishment`, `Academic Session`, `Registration No`, `Enrollment No`, `Designation`, `District`, `Self Employment Description`, etc.) on or off in real time.
- One-click column presets:
  - **Exact PDF Format (6 Cols)**
  - **+ Trainee & Estab. Contact (9 Cols)**
  - **All 13 Dept. Portal Columns**
  - **Unemployed Calling Sheet**

### 4. Multi-Session Filters, KPIs & Live Search
- Real-time KPI summary strip displaying `Total Pass-outs`, `Total Engaged`, `Job + Apprentice`, `Self Employed`, `Higher Edu / Another ITI`, and `Unemployed Trainees` with live percentages.
- Filter simultaneously by **Admission Year / Session**, **Pass-out Year**, **Name Of Trade**, **Career Status**, **Establishment Address / District**, and instant **Live Search**.

### 5. Customizable Official Header, Print / PDF & Multi-Sheet Excel Export
- Customize Department Name, Name of ITI, Report Title, Report Date, Branch Name, and Prepared By / Principal signature lines.
- Print in **A4 Portrait** (PDF Style Trade Pages) or **A4 Landscape** (Wide 18-Column Summary).
- Export the active report view to `.xlsx` or export all 3 sheets together as a formatted multi-sheet Excel workbook.

---

## Local Development

```bash
# Install dependencies
npm install --legacy-peer-deps

# Start local development server on port 3000
npm run dev

# Build production bundle into ./dist
npm run build
```

---

## Deploying to GitHub Pages

This project is pre-configured for automated GitHub Pages deployment via `.github/workflows/deploy.yml` and `base: './'` in `vite.config.ts`:

1. Push this repository to GitHub (`main` or `master` branch).
2. In your GitHub repository, navigate to **Settings** -> **Pages**.
3. Under **Build and deployment** -> **Source**, select **GitHub Actions**.
4. The **`Deploy Vite App to GitHub Pages`** workflow will run automatically and publish your live site URL.
