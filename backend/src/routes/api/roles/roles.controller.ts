import { Body, Controller, Get, Logger, Post } from '@nestjs/common';
import {
    RoleCreateRequest,
    RoleCreateResponse,
    RoleDeleteRequest,
    RoleDeleteResponse,
    RoleInfoRequest,
    RoleInfoResponse,
    RoleListResponse,
    RoleUpdateRequest,
    RoleUpdateResponse,
    SpecialRolesResponse,
} from 'picsur-shared/dist/dto/api/roles.dto';
import { FT, Fail, ThrowIfFailed } from 'picsur-shared/dist/types/failable';
import { RoleDbService } from '../../../collections/role-db/role-db.service.js';
import { UserDbService } from '../../../collections/user-db/user-db.service.js';
import { EasyThrottle } from '../../../decorators/easy-throttle.decorator.js';
import {
    GetPermissions,
    RequiredPermissions,
} from '../../../decorators/permissions.decorator.js';
import { Returns } from '../../../decorators/returns.decorator.js';
import { Permission } from '../../../models/constants/permissions.const.js';
import type { Permissions } from '../../../models/constants/permissions.const.js';
import {
    DefaultRolesList,
    ImmutableRolesList,
    RolePermissionsLocks,
    SoulBoundRolesList,
    UndeletableRolesList,
} from '../../../models/constants/roles.const.js';
import { isPermissionsArray } from '../../../models/validators/permissions.validator.js';

@Controller('api/roles')
@RequiredPermissions(Permission.RoleAdmin)
export class RolesController {
  private readonly logger = new Logger(RolesController.name);

  constructor(
    private readonly rolesService: RoleDbService,
    private readonly usersService: UserDbService,
  ) {}

  @Get('list')
  @Returns(RoleListResponse)
  async getRoles(): Promise<RoleListResponse> {
    const roles = ThrowIfFailed(await this.rolesService.findAll());

    return {
      results: roles,
      total: roles.length,
    };
  }

  @Post('info')
  @Returns(RoleInfoResponse)
  async getRole(@Body() body: RoleInfoRequest): Promise<RoleInfoResponse> {
    const role = ThrowIfFailed(await this.rolesService.findOne(body.name));

    return role;
  }

  @Post('update')
  @Returns(RoleUpdateResponse)
  @EasyThrottle(20)
  async updateRole(
    @Body() body: RoleUpdateRequest,
    @GetPermissions() requesterPermissions: Permissions,
  ): Promise<RoleUpdateResponse> {
    const permissions = body.permissions;
    if (!isPermissionsArray(permissions)) {
      throw Fail(FT.UsrValidation, 'Invalid permissions array');
    }

    const existing = ThrowIfFailed(await this.rolesService.findOne(body.name));
    const added = permissions.filter((p) => !existing.permissions.includes(p));
    this.assertCanGrant(added, requesterPermissions);
    this.assertNotAdminForGuest(body.name, added);

    const updatedRole = ThrowIfFailed(
      await this.rolesService.setPermissions(body.name, permissions),
    );

    return updatedRole;
  }

  @Post('create')
  @Returns(RoleCreateResponse)
  @EasyThrottle(10)
  async createRole(
    @Body() role: RoleCreateRequest,
    @GetPermissions() requesterPermissions: Permissions,
  ): Promise<RoleCreateResponse> {
    const permissions = role.permissions;
    if (!isPermissionsArray(permissions)) {
      throw Fail(FT.UsrValidation, 'Invalid permissions array');
    }
    this.assertCanGrant(permissions, requesterPermissions);

    const newRole = ThrowIfFailed(
      await this.rolesService.create(role.name, permissions),
    );

    return newRole;
  }

  @Post('delete')
  @Returns(RoleDeleteResponse)
  async deleteRole(
    @Body() role: RoleDeleteRequest,
  ): Promise<RoleDeleteResponse> {
    const deletedRole = ThrowIfFailed(
      await this.rolesService.delete(role.name),
    );

    ThrowIfFailed(await this.usersService.removeRoleEveryone(role.name));

    return deletedRole;
  }

  // Nobody may hand out permissions they do not hold themselves, otherwise a
  // RoleAdmin could escalate to full admin through the 'user' or 'guest' role
  private assertCanGrant(granted: string[], requester: Permissions) {
    const notHeld = granted.filter(
      (p) => !requester.includes(p as Permission),
    );
    if (notHeld.length > 0) {
      throw Fail(
        FT.Permission,
        `Cannot grant permissions you do not have: ${notHeld.join(', ')}`,
      );
    }
  }

  // The guest role applies to every anonymous visitor, never give it admin powers
  private assertNotAdminForGuest(role: string, granted: string[]) {
    if (role !== 'guest') return;
    const adminPermissions = granted.filter((p) => p.endsWith('-admin'));
    if (adminPermissions.length > 0) {
      throw Fail(
        FT.Permission,
        `The guest role cannot have admin permissions: ${adminPermissions.join(', ')}`,
      );
    }
  }

  @Get('special')
  @Returns(SpecialRolesResponse)
  async getSpecialRoles(): Promise<SpecialRolesResponse> {
    return {
      SoulBoundRoles: SoulBoundRolesList,
      ImmutableRoles: ImmutableRolesList,
      UndeletableRoles: UndeletableRolesList,
      DefaultRoles: DefaultRolesList,
      LockedPermissions: RolePermissionsLocks,
    };
  }
}
