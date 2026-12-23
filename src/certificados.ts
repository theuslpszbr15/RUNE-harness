import tls from 'node:tls';

// Company networks inspect HTTPS with their own root certificate: Windows trusts it, Node doesn't ("fetch failed").
const t = tls as typeof tls & {
	setDefaultCACertificates?: (certificados: string[]) => void;
	getCACertificates?: (tipo: 'default' | 'system') => string[];
};
if (t.setDefaultCACertificates && t.getCACertificates) {
	try {
		t.setDefaultCACertificates([...new Set([...t.getCACertificates('default'), ...t.getCACertificates('system')])]);
	} catch {
		// Without the system store the bundled certificates still apply.
	}
}
