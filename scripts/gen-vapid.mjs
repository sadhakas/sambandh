// Prints a VAPID key pair (P-256, base64url) for Web Push. Run once; keep the private key secret.
import { createECDH } from 'node:crypto';

const ecdh = createECDH('prime256v1');
ecdh.generateKeys();
const b64 = (b) => b.toString('base64url');
console.log(`VAPID_PUBLIC_KEY=${b64(ecdh.getPublicKey())}`);
console.log(`VAPID_PRIVATE_KEY=${b64(ecdh.getPrivateKey())}`);
