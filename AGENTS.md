# Project architecture
- Managed organization pages reuse existing admin pages under ManagedOrgProvider; null context preserves existing admin requests, while managed requests use explicit organization scope and approved RPCs to prevent cross-organization data mixing.
