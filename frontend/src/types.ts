export type Role = 'OWNER' | 'EDITOR' | 'VIEWER';

export interface User {
  id: string;
  username: string;
  displayName: string;
  isAdmin?: boolean;
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
  disabled: boolean;
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  ownerId: string;
  role: Role;
  updatedAt: string;
  memberCount: number;
}

export interface Member {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
}

export interface ProjectDetails {
  project: ProjectSummary;
  members: Member[];
}
