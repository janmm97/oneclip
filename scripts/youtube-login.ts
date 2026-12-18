/**
 * `pnpm youtube-login`: sign in to YouTube once so links download when YouTube says
 * "Sign in to confirm you're not a bot". `--sign-out` forgets the sign-in.
 */
import { parseArgs } from "node:util";
import { config, ensureDirs, signInToYouTube, signOutOfYouTube } from "@oneclip/core";

const { values } = parseArgs({ options: { "sign-out": { type: "boolean", default: false } } });
const cfg = config();
ensureDirs(cfg);

if (values["sign-out"]) {
  signOutOfYouTube(cfg);
  console.log("Signed out: OneClip forgot your YouTube sign-in.");
  process.exit(0);
}

console.log("Opening YouTube's sign-in page in its own browser window…");
const r = await signInToYouTube(cfg, {
  onWindowOpen: () => console.log("Sign in to YouTube there (a spare Google account is safest), then close that window. OneClip waits until you do."),
}).catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
console.log(r.signedIn ? "Signed in. YouTube links now download as you." : "Not signed in: the window closed before YouTube saw a sign-in. Run pnpm youtube-login again.");
process.exit(r.signedIn ? 0 : 1);
