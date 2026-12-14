import { Body, Controller, Get, Logger, Post } from '@nestjs/common';
import {
    GetSpecialUsersResponse,
    UserCreateRequest,
    UserCreateResponse,
    UserDeleteRequest,
    UserDeleteResponse,
    UserInfoRequest,
    UserInfoResponse,
    UserListRequest,
    UserListResponse,
    UserUpdateRequest,
    UserUpdateResponse,
} from 'picsur-shared/dist/dto/api/user-manage.dto';
import { Fail, FT, ThrowIfFailed } from 'picsur-shared/dist/types/failable';
import { RoleDbService } from '../../../collections/role-db/role-db.service.js';
import { UserDbService } from '../../../collections/user-db/user-db.service.js';
import { EasyThrottle } from '../../../decorators/easy-throttle.decorator.js';
import {
    GetPermissions,
    RequiredPermissions,
} from '../../../decorators/permissions.decorator.js';
import { ReqUserID } from '../../../decorators/request-user.decorator.js';
import { Returns } from '../../../decorators/returns.decorator.js';
import { Permission } from '../../../models/constants/permissions.const.js';
import type { Permissions } from '../../../models/constants/permissions.const.js';
import {
    ImmutableUsersList,
    LockedLoginUsersList,
    UndeletableUsersList,
} from '../../../models/constants/special-users.const.js';
import { EUserBackend2EUser } from '../../../models/transformers/user.transformer.js';

@Controller('api/user')
@RequiredPermissions(Permission.UserAdmin)
export class UserAdminController {
  private readonly logger = new Logger(UserAdminController.name);

  constructor(
    private readonly usersService: UserDbService,
    private readonly rolesService: RoleDbService,
  ) {}

  // Nobody may give out roles with permissions they do not hold themselves,
  // otherwise a UserAdmin could make themselves (or anyone) admin
  private async assertCanGrantRoles(
    roles: string[],
    requester: Permissions,
  ): Promise<void> {
    if (roles.length === 0) return;
    const granted = ThrowIfFailed(await this.rolesService.getPermissions(roles));
    const notHeld = granted.filter((p) => !requester.includes(p));
    if (notHeld.length > 0) {
      throw Fail(
        FT.Permission,
        'Cannot grant roles with permissions you do not have',
      );
    }
  }

  @Post('list')
  @Returns(UserListResponse)
  async listUsersPaged(
    @Body() body: UserListRequest,
  ): Promise<UserListResponse> {
    const found = ThrowIfFailed(
      await this.usersService.findMany(body.count, body.page),
    );

    found.results = found.results.map(EUserBackend2EUser);
    return found;
  }

  @Post('create')
  @Returns(UserCreateResponse)
  @EasyThrottle(10)
  async register(
    @Body() create: UserCreateRequest,
    @GetPermissions() requesterPermissions: Permissions,
  ): Promise<UserCreateResponse> {
    await this.assertCanGrantRoles(create.roles, requesterPermissions);

    const user = ThrowIfFailed(
      await this.usersService.create(
        create.username,
        create.password,
        create.roles,
      ),
    );

    return EUserBackend2EUser(user);
  }

  @Post('delete')
  @Returns(UserDeleteResponse)
  async delete(@Body() body: UserDeleteRequest): Promise<UserDeleteResponse> {
    const user = ThrowIfFailed(await this.usersService.delete(body.id));

    return EUserBackend2EUser(user);
  }

  @Post('info')
  @Returns(UserInfoResponse)
  async getUser(@Body() body: UserInfoRequest): Promise<UserInfoResponse> {
    const user = ThrowIfFailed(await this.usersService.findOne(body.id));

    return EUserBackend2EUser(user);
  }

  @Post('update')
  @Returns(UserUpdateResponse)
  @EasyThrottle(20)
  async setPermissions(
    @Body() body: UserUpdateRequest,
    @ReqUserID() requesterID: string,
    @GetPermissions() requesterPermissions: Permissions,
  ): Promise<UserUpdateResponse> {
    let user = ThrowIfFailed(await this.usersService.findOne(body.id));

    // Only a system user itself (e.g. admin) may change its own password,
    // otherwise anyone with UserAdmin could take over the admin account
    if (
      body.password &&
      ImmutableUsersList.includes(user.username) &&
      user.id !== requesterID
    ) {
      throw Fail(FT.Permission, 'Cannot change the password of this user');
    }

    if (body.roles) {
      const added = body.roles.filter((r) => !user.roles.includes(r));
      await this.assertCanGrantRoles(added, requesterPermissions);
      user = ThrowIfFailed(
        await this.usersService.setRoles(body.id, body.roles),
      );
    }

    if (body.password) {
      user = ThrowIfFailed(
        await this.usersService.updatePassword(body.id, body.password),
      );
    }

    return EUserBackend2EUser(user);
  }

  @Get('special')
  @Returns(GetSpecialUsersResponse)
  async getSpecial(): Promise<GetSpecialUsersResponse> {
    return {
      ImmutableUsersList,
      LockedLoginUsersList,
      UndeletableUsersList,
    };
  }
}
