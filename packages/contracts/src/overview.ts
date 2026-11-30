export interface ServiceOverviewEngineer {
  id: string;
  name: string;
  duty: 'PRIMARY' | 'BACKUP';
  validFrom: string | null;
  validTo: string | null;
}

export interface ServiceOverviewItem {
  code: string;
  name: string;
  type: string;
  groupId: string;
  groupName: string;
  domainId: string | null;
  domainName: string | null;
  systemId: string | null;
  systemName: string | null;
  positionId: string | null;
  positionName: string | null;
  engineers: ServiceOverviewEngineer[];
}

export interface ServiceOverviewResponse {
  items: ServiceOverviewItem[];
}

export interface EngineerAppointment {
  positionId: string;
  positionName: string;
  domainId: string;
  domainName: string;
  groupId: string;
  groupName: string;
  duty: string;
  validFrom: string | null;
  validTo: string | null;
}

export interface EngineerScheduleRow {
  engineerId: string;
  engineerName: string;
  appointments: EngineerAppointment[];
}

export interface EngineerScheduleResponse {
  items: EngineerScheduleRow[];
}
