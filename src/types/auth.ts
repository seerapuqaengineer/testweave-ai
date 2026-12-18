import type { QAProject } from './qa';

export type ProjectRole = 'admin' | 'member' | 'viewer';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  createdAt: string;
}

export interface ProjectWithRole {
  project: QAProject;
  role: ProjectRole;
  ownerId: string;
}

export interface ProjectMemberItem {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  userId: string;
  fullName: string;
  email: string;
  role: ProjectRole;
  isOwner: boolean;
  joinedAt: string;
}

export interface ProjectInvitationItem {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  email: string;
  role: ProjectRole;
  token: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt: string;
  expiresAt: string;
}

export interface InvitationPreview {
  valid: boolean;
  projectId?: string;
  projectName?: string;
  projectCode?: string;
  email?: string;
  role?: ProjectRole;
  status?: string;
  expiresAt?: string;
  reason?: string;
}
