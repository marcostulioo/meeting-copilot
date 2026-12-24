// electron-builder afterSign hook: signs the app again with a stable local certificate when one
// is in the keychain (made by scripts/make-signing-identity.sh), before the .dmg is built.
//
// electron-builder only signs with identities macOS trusts, so it signs ad hoc; codesign itself
// accepts the self-signed certificate. The point is the identity macOS ties privacy grants to:
// ad hoc it is the hash of this exact build (asked again after every update); with a certificate
// it is "this bundle id, signed by this certificate", the same for every build.
//
// MEETING_COPILOT_SIGNING_IDENTITY names another certificate; set it to "-" to stay ad hoc.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const DEFAULT_IDENTITY = 'Meeting Copilot Local Signing'

/** The SHA-1 of the code-signing certificate called `name`, trusted or not, if there is one. */
function findIdentity(name) {
  const identities = execFileSync('security', ['find-identity', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  for (const line of identities.split('\n')) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.*)"/.exec(line)
    if (match && match[2] === name) return match[1]
  }
  return undefined
}

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const name = process.env.MEETING_COPILOT_SIGNING_IDENTITY || DEFAULT_IDENTITY
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const hash = name === '-' ? undefined : findIdentity(name)
  if (!hash) {
    console.log(
      `  • ad-hoc signature: no "${name}" certificate (npm run make:signing-identity makes one; ` +
        'without it macOS asks for the recording permissions again after each update)'
    )
    return
  }
  console.log(`  • signing with "${name}" (${hash}), so privacy grants survive updates`)
  // --deep signs the nested helpers and frameworks too; no hardened runtime, no entitlements.
  execFileSync('codesign', ['--force', '--deep', '--sign', hash, app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
