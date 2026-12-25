# The Bridge of Khazad-dûm

A browser-based 3D WebGL2 boss duel set on the Bridge of Khazad-dûm, built with React, Vite, TypeScript, Tailwind CSS, and Three.js. Runs completely client-side as a static site—no backend server or API keys required.

## Controls

- **WASD / Arrow Keys**: Move across the full bridge
- **Space**: Dodge dash
- **Left Click (LMB)**: Staff light beam, lightning bolt, and Glamdring strike
- **Right Click (RMB, hold)**: Soft blue-white Istari globe shield (timed raise triggers parry)
- **Q**: *Light of Anor* (blinds the Balrog and fires a bright staff beam)
- **E**: *Wizard Speech* (protection ward, knockback, and scaled healing)
- **R**: *Flame of Anor* pillar
- **V**: Toggle 3rd-person / 1st-person camera
- **H**: Hide / show HUD

## Deploy to Free GitHub Pages

This repository is preconfigured for static GitHub Pages hosting using relative asset paths (`./`) and an automated GitHub Actions workflow (`.github/workflows/deploy-pages.yml`).

1. Push this repository to GitHub with your code on the **`main`** branch.
2. Open your repository on GitHub and go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Wait for the **Deploy to GitHub Pages** workflow in the **Actions** tab to finish (or run it manually via **Run workflow**).
5. Your game will be live at `https://<your-username>.github.io/<your-repo-name>/`.

## Local Development & Static Build

```bash
npm install
npm run dev      # Start local dev server
npm run build    # Output static production bundle to dist/
npm run preview  # Preview the built dist/ folder locally
```

Everything required to run the game (code, styles, both 3D character models, soundtrack, and voice/roar clips) is bundled or copied directly into `dist/`, including `.nojekyll` so GitHub Pages serves every file verbatim.

## Disclaimer

Unofficial Non-Profit Fan Project. All Rights Reserved to the respective copyright and trademark holders. The Lord of the Rings, Middle-earth, Gandalf, the Balrog, and all related characters, names, and elements are the exclusive property of The Tolkien Estate, Middle-earth Enterprises, LLC (Embracer Group), and New Line Productions, Inc. / Warner Bros. Entertainment Inc. Created purely for non-commercial fan enjoyment with no affiliation or endorsement implied.
