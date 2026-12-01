import { Controller, Get, Headers, NotFoundException } from '@nestjs/common';
import type { ServiceOverviewItem, ServiceOverviewResponse, EngineerScheduleRow, EngineerScheduleResponse } from '@itsm/contracts';
import { AuthService } from './auth.service.js';
import { Database } from './database.service.js';

type HeadersMap = Record<string, string | undefined>;

@Controller()
export class OverviewController {
  constructor(private readonly db: Database, private readonly auth: AuthService) {}

  private identity(h: HeadersMap) {
    return this.auth.identity({ devUser: h['x-dev-user'], cookie: h.cookie });
  }

  @Get('service-overview')
  async serviceOverview(@Headers() h: HeadersMap): Promise<ServiceOverviewResponse> {
    const actor = await this.identity(h);
    if (!actor.groups.length && !actor.canManageRouting && !actor.canCoordinate)
      throw new NotFoundException();
    const rows = await this.db.pool.query(`SELECT c.code, c.name, c.type, c.published,
        g.id AS group_id, g.name AS group_name,
        r."domainId" AS domain_id, d.name AS domain_name,
        r."systemId" AS system_id, s.name AS system_name,
        p.id AS position_id, p.name AS position_name,
        a."employeeId" AS employee_id, e.display_name AS engineer_name, a.duty,
        a."validFrom" AS valid_from, a."validTo" AS valid_to
      FROM service_catalog c
      JOIN support_groups g ON g.id = c.group_id AND g.enabled
      LEFT JOIN service_position_routes r ON r."serviceCode" = c.code AND r.enabled
      LEFT JOIN service_domains d ON d.id = r."domainId" AND d.enabled
      LEFT JOIN business_systems s ON s.id = r."systemId" AND s.enabled
      LEFT JOIN support_positions p ON p.id = r."primaryPositionId" AND p.enabled
      LEFT JOIN position_appointments a ON a."positionId" = p.id AND a.enabled
      LEFT JOIN employees e ON e.id = a."employeeId" AND e.active
      WHERE c.published = true
      ORDER BY c.sort_order, c.code, a.duty, e.display_name`, []);

    const items = new Map<string, ServiceOverviewItem>();
    for (const row of rows.rows) {
      const existing = items.get(row.code);
      if (existing) {
        if (row.employee_id) existing.engineers.push({
          id: row.employee_id, name: row.engineer_name, duty: row.duty,
          validFrom: row.valid_from?.toISOString() ?? null, validTo: row.valid_to?.toISOString() ?? null,
        });
        continue;
      }
      items.set(row.code, {
        code: row.code, name: row.name, type: row.type,
        groupId: row.group_id, groupName: row.group_name,
        domainId: row.domain_id ?? null, domainName: row.domain_name ?? null,
        systemId: row.system_id ?? null, systemName: row.system_name ?? null,
        positionId: row.position_id ?? null, positionName: row.position_name ?? null,
        engineers: row.employee_id ? [{
          id: row.employee_id, name: row.engineer_name, duty: row.duty,
          validFrom: row.valid_from?.toISOString() ?? null, validTo: row.valid_to?.toISOString() ?? null,
        }] : [],
      });
    }
    return { items: [...items.values()] };
  }

  @Get('engineer-schedule')
  async engineerSchedule(@Headers() h: HeadersMap): Promise<EngineerScheduleResponse> {
    const actor = await this.identity(h);
    if (!actor.groups.length && !actor.canManageRouting && !actor.canCoordinate)
      throw new NotFoundException();
    const rows = await this.db.pool.query(`SELECT a."employeeId" AS employee_id, e.display_name AS engineer_name,
        a."positionId" AS position_id, p.name AS position_name,
        d.id AS domain_id, d.name AS domain_name,
        g.id AS group_id, g.name AS group_name,
        a.duty, a."validFrom" AS valid_from, a."validTo" AS valid_to
      FROM position_appointments a
      JOIN employees e ON e.id = a."employeeId" AND e.active
      JOIN support_positions p ON p.id = a."positionId" AND p.enabled
      JOIN service_domains d ON d.id = p."domainId" AND d.enabled
      JOIN support_groups g ON g.id = p."groupId" AND g.enabled
      WHERE a.enabled = true
      ORDER BY e.display_name, d.name, p.name, a.duty`, []);

    const items = new Map<string, EngineerScheduleRow>();
    for (const row of rows.rows) {
      const existing = items.get(row.employee_id);
      const appointment = {
        positionId: row.position_id, positionName: row.position_name,
        domainId: row.domain_id, domainName: row.domain_name,
        groupId: row.group_id, groupName: row.group_name,
        duty: row.duty,
        validFrom: row.valid_from?.toISOString() ?? null, validTo: row.valid_to?.toISOString() ?? null,
      };
      if (existing) { existing.appointments.push(appointment); continue; }
      items.set(row.employee_id, {
        engineerId: row.employee_id, engineerName: row.engineer_name, appointments: [appointment],
      });
    }
    return { items: [...items.values()] };
  }
}
