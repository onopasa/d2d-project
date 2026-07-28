# D2D @ 3.5 GHz — TDD Coexistence Simulator

Προσομοίωση επίδρασης χρονισμού (Blanked DL / Unusable DL / Total DL Impact /
Interfered UL) για D2D δορυφορικά συστήματα στη ζώνη 3.5 GHz TDD.

## Δομή του project

```
d2d-project/
├── index.html      ← το αρχείο που ανοίγεις στον browser
├── app.jsx          ← ο πραγματικός κώδικας της εφαρμογής (εδώ κάνεις τις αλλαγές σου)
├── styles.css       ← το στυλ (dark theme, χρώματα, layout)
└── README.md        ← αυτό το αρχείο
```

Το `index.html` απλά φορτώνει τη React, τη Babel (για να μετατρέπει το JSX σε
JavaScript μέσα στον browser, χωρίς να χρειάζεται build step) και τα δικά μας
`app.jsx` / `styles.css`. Έτσι μπορείς να ανοίξεις το `app.jsx` σε ένα απλό
editor και να δεις/αλλάξεις όλη τη λογική της εφαρμογής (αλγόριθμος, UI,
γραφήματα) χωρίς Node.js, χωρίς npm install, χωρίς build.

## ⚠️ Σημαντικό: γιατί ΔΕΝ αρκεί απλό διπλό-κλικ

Αν κάνεις διπλό-κλικ στο `index.html`, ο browser θα ανοίξει μια **κενή**
σελίδα. Αυτό συμβαίνει επειδή οι browsers μπλοκάρουν (για λόγους ασφαλείας,
CORS) το φόρτωμα του `app.jsx` όταν το άνοιγμα γίνεται με το πρωτόκολλο
`file://`. Χρειάζεται να το σερβίρεις μέσω ενός (τοπικού έστω) web server.
Παρακάτω δίνω τον πιο απλό τρόπο.

---

## Βήμα 1 — Άνοιγμα στο VS Code

1. Αποσυμπίεσε το zip σε έναν φάκελο, π.χ. `Documents/d2d-project`.
2. Άνοιξε το VS Code.
3. `File → Open Folder…` και διάλεξε τον φάκελο `d2d-project`.
4. Θα δεις στο αριστερό sidebar τα 3 αρχεία (`index.html`, `app.jsx`, `styles.css`).

## Βήμα 2 — Προβολή στον browser (τοπικά, με Live Server)

Ο πιο εύκολος τρόπος μέσα από το VS Code:

1. Πήγαινε στο **Extensions** (το εικονίδιο με τα τετράγωνα, αριστερή μπάρα)
   και ψάξε **"Live Server"** (του Ritwick Dey). Πάτα **Install**.
2. Μετά την εγκατάσταση, κάνε δεξί-κλικ πάνω στο `index.html` μέσα στο VS Code
   και επίλεξε **"Open with Live Server"**.
3. Θα ανοίξει αυτόματα ο browser σου στο `http://127.0.0.1:5500/index.html`
   με την εφαρμογή να λειτουργεί κανονικά.
4. Κάθε φορά που αλλάζεις κάτι στο `app.jsx` και το αποθηκεύεις (`Ctrl+S`),
   ο browser θα κάνει αυτόματα refresh — άμεση ανατροφοδότηση χωρίς build.

Εναλλακτικά, αν έχεις ήδη Python εγκατεστημένο, μπορείς από το terminal:
```bash
cd d2d-project
python3 -m http.server 8000
```
και μετά άνοιξε στον browser: `http://localhost:8000`

## Βήμα 3 — Ανέβασμα στο GitHub

1. Δημιούργησε καινούριο repository στο GitHub (π.χ. `d2d-simulator`) — μπορεί
   να είναι private ή public.
2. Μέσα στο VS Code, άνοιξε το **Source Control** tab (το εικονίδιο branch,
   αριστερή μπάρα) και πάτα **"Initialize Repository"**.
3. Πρόσθεσε όλα τα αρχεία (`+` δίπλα σε "Changes"), γράψε ένα commit message
   (π.χ. "initial commit") και πάτα **✓ Commit**.
4. Πάτα **"Publish Branch"** (ή "Publish to GitHub" αν σου το προτείνει το
   VS Code) — θα σου ζητήσει να συνδεθείς στον λογαριασμό σου GitHub, και θα
   δημιουργήσει/συνδέσει αυτόματα το remote repository.

   Εναλλακτικά από terminal:
   ```bash
   cd d2d-project
   git init
   git add .
   git commit -m "initial commit"
   git branch -M main
   git remote add origin https://github.com/<username>/d2d-simulator.git
   git push -u origin main
   ```

## Βήμα 4 — Δημόσιο link για παρουσίαση (GitHub Pages)

Αυτό σου δίνει ένα **μόνιμο public URL** που ανοίγει κατευθείαν σε browser,
χωρίς Live Server, χωρίς Claude, χωρίς τίποτα άλλο — ιδανικό για παρουσίαση:

1. Στο GitHub, μπες στο repository σου → **Settings** → **Pages** (αριστερό μενού).
2. Στο **"Build and deployment" → "Source"**, επίλεξε **"Deploy from a branch"**.
3. Στο **"Branch"**, επίλεξε `main` και φάκελο `/ (root)`, μετά **Save**.
4. Περίμενε ~1 λεπτό. Θα εμφανιστεί ένα μήνυμα με το URL, κάτι σαν:
   `https://<username>.github.io/d2d-simulator/`
5. Άνοιξε αυτό το link σε οποιονδήποτε browser — έτοιμο για παρουσίαση.

Κάθε φορά που κάνεις `git push` νέων αλλαγών, το GitHub Pages ενημερώνεται
αυτόματα μέσα σε ~1 λεπτό.

---

## Πώς είναι οργανωμένος ο κώδικας (app.jsx)

Το `app.jsx` έχει, με τη σειρά:

1. **TIMING ADVANCE (TA) MODULE** — πώς υπολογίζεται το TA (βαθμονομημένο στα
   4 σημεία αναφοράς: 30°→3.5ms, 40°→3.0ms, 50°→2.5ms, 90°→2.0ms).
2. **FRAME STRUCTURE MODULE** — κατασκευή των συμβόλων D/GAP/UL για τα δύο
   frame structures (Frame A: DDDSU, Frame B: DDDSUUDDDD).
3. **VERIFIED WORKBOOK REFERENCE DATA** — τα επαληθευμένα δεδομένα από το
   Excel, για ακριβή αναπαραγωγή στις 4 γωνίες αναφοράς.
4. **SIMULATION ENGINE** (`simulateFrame`) — η βασική συνάρτηση υπολογισμού.
5. **UI COMPONENTS** — τα React components (γραφήματα, πίνακες, οπτικοποίηση
   τροχιάς, κ.λπ.)
6. **APP SHELL** (`function App()`) — το κεντρικό component με όλα τα controls.

Αν θέλεις να αλλάξεις π.χ. τα χρώματα, πήγαινε στο `styles.css` (μεταβλητές
CSS στην αρχή, `:root { --cyan: ...; --blanked: ...; }`). Αν θέλεις να
αλλάξεις τη λογική/αλγόριθμο, ψάξε στο `app.jsx` τη συνάρτηση `simulateFrame`.
