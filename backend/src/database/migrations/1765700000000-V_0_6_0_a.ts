import { MigrationInterface, QueryRunner } from 'typeorm';

// Security update:
// - users get a token_version, all login tokens carry it, bumping it (e.g. on
//   a password change) revokes every token of that user
// - API keys are stored as a SHA-256 hash instead of in plain text. Existing
//   keys keep working, incoming keys are hashed before they are looked up.
export class V060A1765700000000 implements MigrationInterface {
  name = 'V060A1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "e_user_backend" ADD "token_version" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `UPDATE "e_api_key_backend" SET "key" = encode(sha256(convert_to("key", 'UTF8')), 'hex') WHERE length("key") = 32`,
    );
  }

  public async down(): Promise<void> {
    // Hashed API keys can not be turned back into plain text
    throw new Error('Migration V060A1765700000000 can not be reverted');
  }
}
