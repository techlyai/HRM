import { api } from './api';

export type SetupStatus = { configured: boolean; company: { name: string; slug: string } | null };

export const getSetupStatus = () => api<SetupStatus>('/public/setup');
