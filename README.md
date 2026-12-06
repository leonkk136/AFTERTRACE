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

Pro Stellung mindestens drei verschiedene Züge, jeweils mit objektiver Einordnung
(Top / Gut / Ungenau / Schwächer / Zocken und wie viel Gewinnchance der Zug kostet):

| Karte | Bedeutung |
| --- | --- |
| 🟢 **Für dich** | Höchste persönliche Wertung innerhalb deiner Risikogrenze |
| 🔵 **Engine-Bester** | Objektiv bester Zug |
| 🔴 **Riskant: Köder** | Du lässt etwas stehen, das gratis aussieht – schlägt der Gegner zu, bestrafst du ihn |
| 🟠 **Angriff** | Schach, Opfer, Königsdruck, auch wenn er objektiv schwächer ist |
| ⚪ **Sicher & einfach** | Kaum schlechter, ruhig, leicht weiterzuspielen |
| 🟡 **Alternative** | Weitere spielbare Ideen, damit es immer echte Auswahl gibt |

Neben den Engine-Kandidaten prüft die App gezielt aggressive Züge (Schach, Opfer, Angriff auf
die Königsstellung), die die Engine selbst nie vorschlagen würde (`searchmoves`).
Wie viel „Köder“ und „Angriff“ kosten dürfen, stellst du mit der Risikobereitschaft ein (8 % bis 30 %).

### Köder

Für jeden Kandidaten (und für Züge, die neu etwas anbieten) sucht die App den verlockendsten
Schlagzug des Gegners: ungedecktes Material oder „Bauer schlägt Springer“. Die Engine prüft, ob
Schlagen wirklich ein Fehler ist. Ein Köder zählt nur, wenn du nach dem Anbeißen klar besser
stehst als nach dem Bestzug. Wie oft der Gegner anbeißt, schätzt die App aus seiner Wertung
(schwächere Spieler greifen öfter zu).

Beispiel: 1.e4 e5 2.Nf3 Nc6 3.Bb5 Nf6 4.O-O Ng4 5.h3 **h5!** („Fishing Pole“) – nach 6.hxg4? hxg4
öffnet sich die h-Linie gegen den weißen König.

Tippen auf eine Karte spielt den Zug.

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

## Lizenzen

Brett und Figuren: [Chessground](https://github.com/lichess-org/chessground) von Lichess (GPL-3.0)
mit den cburnett-Figuren. Engine: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0).

## Ideen für die nächsten Schritte

- Eigene Partien von Lichess/Chess.com importieren und Stil, Wertung und typische Fehler automatisch ins Profil übernehmen
- Eröffnungsrepertoire: Varianten bevorzugen, die du kennst
- Bedenkzeit berücksichtigen (wenig Zeit → einfachere Züge)
- Ganze Partie analysieren mit Fehlerliste und „hier hättest du riskieren können“
