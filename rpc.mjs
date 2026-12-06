import { createSolanaRpc } from '@solana/kit';

const DEVNET_RPC = 'https://api.devnet.solana.com/';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

export async function connectReceiptRpc(endpoint = DEVNET_RPC) {
  const url = new URL(endpoint);
  const devnet = url.href === DEVNET_RPC;
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  if (!devnet && !local) throw new Error('Use the Solana devnet endpoint or a loopback test validator.');

  const rpc = createSolanaRpc(url.href);
  const genesis = await rpc.getGenesisHash().send({ abortSignal: AbortSignal.timeout(10_000) });
  if (devnet && genesis !== DEVNET_GENESIS) throw new Error('The RPC did not identify as Solana devnet.');
  return { rpc, cluster: devnet ? 'devnet' : 'local' };
}

export async function readAnchorAccount(rpc, receipt, commitment) {
  const { value } = await rpc.getAccountInfo(receipt, { encoding: 'base64', commitment })
    .send({ abortSignal: AbortSignal.timeout(10_000) });
  if (!value) return null;
  return { exists: true, programAddress: value.owner, executable: value.executable, data: Buffer.from(value.data[0], 'base64') };
}
