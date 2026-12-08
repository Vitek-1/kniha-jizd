# kniha-jizd

## Zde je odkaz na stránku:
https://vitek-1.github.io/kniha-jizd/

## Online ukládání jízd

Jízdy se ukládají do veřejného souboru `kniha_jizd.json`. Zápis zajišťuje Cloudflare Worker; GitHub token není součástí webové stránky.

1. V GitHubu vytvoř fine-grained personal access token pouze pro repozitář `Vitek-1/kniha-jizd` s oprávněním **Contents: Read and write**. Token nikam do repozitáře nevkládej ani ho neposílej.
2. Nainstaluj Wrangler (`npm install --global wrangler`), přihlas se (`wrangler login`) a v PowerShellu přejdi do složky `worker`.
3. Nastav tajemství a nasaď Worker:

   ```powershell
   wrangler secret put GITHUB_TOKEN
   wrangler secret put WRITE_PASSWORD
   wrangler deploy
   ```

   `WRITE_PASSWORD` je dlouhé heslo, které budeš zadávat při první změně v každé relaci stránky.
4. Po nasazení zkopíruj adresu Workeru z výstupu Wrangleru do `sync-config.js` jako hodnotu `window.KNIHA_JIZD_SYNC_URL` (bez koncového lomítka) a změnu odešli do větve `main`.

Data může číst kdokoli. Zapisovat je lze pouze s heslem nastaveným jako tajemství Workeru. Při souběžné změně Worker odmítne přepsat novější verzi a stránka ji nejprve znovu načte.
