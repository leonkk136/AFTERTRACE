# Chess Coach

Persönliche Schach-Analyse im Browser. Zeigt dir nicht nur den objektiv besten Zug (Stockfish 19),
sondern auch den Zug, der **für dich** am besten ist: abhängig von deiner Wertung, der des Gegners,
deinem Stil und deiner Risikobereitschaft.

## Starten

```bash
npm install     # kopiert die Stockfish-WASM-Engine nach public/engine
npm run dev     # http://localhost:5173
npm test        # Tests der Coaching-Logik
```

## Online (GitHub Pages)

Jeder Push auf `main` baut die App und veröffentlicht sie über `.github/workflows/pages.yml`
unter `https://leonkk136.github.io/chess-coach/`. Einmalig nötig: unter **Settings → Pages → Source**
„GitHub Actions“ auswählen.

## Was die App vorschlägt

| Karte | Bedeutung |
| --- | --- |
| 🟢 **Für dich** | Höchste persönliche Wertung innerhalb deiner Risikogrenze |
| 🔵 **Engine-Bester** | Objektiv bester Zug (MultiPV 1) |
| 🔴 **Mutig / Risiko** | Aggressiver/schärferer Zug, objektiv noch vertretbar: Opfer, Königsangriff, Fallen |
| ⚪ **Sicher & einfach** | Kaum schlechter, aber ruhig und leicht weiterzuspielen |

Ein Klick auf eine Karte (oder eine Zeile in „Alle Kandidaten“) spielt den Zug.

## Wie „zugeschnitten“ funktioniert (`src/coach.ts`)

1. Stockfish liefert die 5 besten Kandidaten. Bewertungen werden in Gewinnchancen umgerechnet.
2. Für jeden Kandidaten wird zusätzlich berechnet:
   - **Gegner-Schwierigkeit:** Wie groß ist der Abstand zwischen seiner besten und zweitbesten Antwort?
     Muss er einen einzigen Zug finden, steigt die Chance, dass er patzt. Die Wahrscheinlichkeit
     dafür hängt von seiner Wertung ab. Offensichtliche Züge wie Zurückschlagen zählen kaum.
   - **Eigene Schwierigkeit:** Musst du danach selbst präzise sein? Das hängt von deiner Wertung ab.
3. Daraus entsteht ein **praktischer Erwartungswert**. Dazu kommen:
   - **Stil:** Angreifer bekommen Bonus für Schach, Opfer, Königsdruck und Bauernstürme, solide Spieler für Abtausch und Rochade.
   - **Risiko:** bestimmt, wie viel objektive Bewertung du für Chancen opfern darfst (3 % bis 20 % Gewinnchance) und ob Schärfe belohnt oder bestraft wird.
   - **Lage:** Klar besser → sicher verwerten. Klar schlechter → Komplikationen suchen.

## Ideen für die nächsten Schritte

- Eigene Partien von Lichess/Chess.com importieren und Stil, Wertung und typische Fehler automatisch ins Profil übernehmen
- Eröffnungsrepertoire: Varianten bevorzugen, die du kennst
- Bedenkzeit berücksichtigen (wenig Zeit → einfachere Züge)
- Ganze Partie analysieren mit Fehlerliste und „hier hättest du riskieren können“
