'use strict';

var dbm;
var type;
var seed;

/**
  * We receive the dbmigrate dependency from dbmigrate initially.
  * This enables us to not have to rely on NODE_PATH.
  */
exports.setup = function(options, seedLink) {
  dbm = options.dbmigrate;
  type = dbm.dataType;
  seed = seedLink;
};

// path en varchar(100) : trop court pour une réf. s3://<bucket>/<préfixe><uuid>_complet_0.pdf
exports.up = async function(db) {
  await db.runSql('ALTER TABLE attestations_productions ALTER COLUMN path TYPE text')
};

exports.down = async function(db) {
  await db.runSql('ALTER TABLE attestations_productions ALTER COLUMN path TYPE varchar(100) USING left(path, 100)')
};

exports._meta = {
  "version": 1
};
