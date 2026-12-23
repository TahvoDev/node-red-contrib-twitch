import type { NodeAPI } from 'node-red';

interface CredentialRuntime {
  nodes: {
    getCredentials: NodeAPI['nodes']['getCredentials'];
    exportCredentials(): Promise<Record<string, unknown>>;
    getCredentialKeyType(): string;
  };
  storage: { saveCredentials(credentials: object): Promise<void> };
}

// The node API exposes the cache but omits export and storage. Find the
// already-loaded host runtime, even when the palette is installed in userDir
// and cannot resolve Node-RED's modules. Never load a second runtime.
function hostRuntime(RED: NodeAPI): CredentialRuntime | undefined {
  for (const [filename, entry] of Object.entries(require.cache)) {
    if (!/[/\\]@node-red[/\\]runtime[/\\]lib[/\\]index\.js$/.test(filename)) continue;
    const runtime = entry?.exports?._ as CredentialRuntime | undefined;
    if (runtime?.nodes?.getCredentials === RED.nodes.getCredentials) return runtime;
  }
}

export function credentialWriter(RED: NodeAPI) {
  const runtime = hostRuntime(RED);
  // Each export covers every account. Keep writes in refresh order so a
  // slower save cannot replace a newer snapshot.
  let pending = Promise.resolve();
  return (update: () => Promise<boolean>, onError: () => void) => {
    pending = pending.then(async () => {
      if (!await update()) return;
      const settings = RED.settings as { readOnly?: boolean };
      if (settings?.readOnly || !runtime?.storage?.saveCredentials || !runtime.nodes.getCredentialKeyType) {
        throw new Error('Credential storage unavailable');
      }
      const snapshot = await runtime.nodes.exportCredentials();
      // Node-RED can return the raw cache if encryption fails.
      if (runtime.nodes.getCredentialKeyType() !== 'disabled' && typeof snapshot?.$ !== 'string') {
        throw new Error('Credential encryption failed');
      }
      await runtime.storage.saveCredentials(snapshot);
    }).catch(onError);
    return pending;
  };
}
