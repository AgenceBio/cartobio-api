'use strict'

const convict = require('convict')
const formatWithValidator = require('./config-formatters.js')
// @ts-ignore
const { version } = require('../package.json')
require('dotenv').config()

convict.addFormats(formatWithValidator)

/**
 * This makes type checking work even if we don't use typescript !
 *
 * @type {convict.Config<{
 *    port: number,
 *    host: string,
 *    frontendUrl: string,
 *    databaseUrl: string,
 *    testDatabaseName: string,
 *    migrations: {
 *      onStart: boolean
 *    },
 *    datagouv: {
 *      datasetApiUrl: string
 *    },
 *    douanes: {
 *      baseUrl: string,
 *      socksProxy: string
 *    }
 *    geofolia: {
 *      api: {
 *        host: string,
 *        serviceCode: string,
 *        scope: string,
 *        subscriptionKey: string,
 *      },
 *      oauth: {
 *        clientId: string,
 *        clientSecret: string,
 *        host: string,
 *        tenant: string,
 *      }
 *    },
 *    env: string,
 *    environment: string,
 *    reportErrors: boolean,
 *    jwtSecret: string,
 *    version: string,
 *    notifications: {
 *      endpoint: string,
 *      origin: string,
 *      publicKey: string,
 *      serviceToken: string,
 *      cartobio: {
 *        user: string,
 *        password: string
 *      },
 *      sso: {
 *        host: string,
 *        clientId: string,
 *        clientSecret: string,
 *        authorizationMethod: string,
 *        callbackUri: string
 *      }
 *    },
 *    sentry: {
 *      dsn: string
 *    },
 *    attestationsProductions: {
 *      storage: 'local'|'s3',
 *      directory: string,
 *      s3: {
 *        endpoint: string,
 *        region: string,
 *        bucket: string,
 *        prefix: string,
 *        forcePathStyle: boolean,
 *        accessKeyId: string,
 *        secretAccessKey: string
 *      }
 *    },
 *    mail: {
*      mailUrl: string
*    }
 * }>}
 */
module.exports = convict({
  port: {
    default: 8000,
    format: 'port',
    env: 'PORT'
  },
  host: {
    default: '127.0.0.1',
    format: 'ipaddress',
    env: 'HOST'
  },
  frontendUrl: {
    default: 'https://cartobio.agencebio.org',
    format: 'url',
    env: 'FRONTEND_URL'
  },
  databaseUrl: {
    sensitive: true,
    default: 'postgresql://docker:docker@localhost:15432/gis',
    format: 'pg-url',
    env: 'DATABASE_URL'
  },
  testDatabaseName: {
    sensitive: true,
    default: 'test'
  },
  migrations: {
    onStart: {
      // false : migrations hors démarrage (npm run migrate, 1 fois avant le déploiement) ;
      // recommandé dès 2 instances de l'API : sinon chaque instance joue db-migrate up au boot, en parallèle
      default: true,
      format: 'strict-boolean',
      env: 'MIGRATIONS_ON_START'
    }
  },
  geofolia: {
    api: {
      host: {
        default: 'https://prod-geofolink.azure-api.net',
        format: 'url',
        env: 'GEOFOLIA_API_HOST'
      },
      scope: {
        default: 'https://b2cprodgeofolink.onmicrosoft.com/prod-geofolink/.default',
        format: 'url',
        env: 'GEOFOLIA_API_SCOPE'
      },
      serviceCode: {
        default: 'FR-CARTOBIO-DATA-FIELDS',
        format: String,
        env: 'GEOFOLIA_API_SERVICE_CODE'
      },
      subscriptionKey: {
        default: null,
        format: 'url',
        env: 'GEOFOLIA_API_SUBSCRIPTION_KEY'
      }
    },
    oauth: {
      clientId: {
        default: null,
        format: 'uuid',
        env: 'GEOFOLIA_OAUTH_CLIENT_ID'
      },
      clientSecret: {
        default: null,
        format: String,
        env: 'GEOFOLIA_OAUTH_CLIENT_SECRET'
      },
      host: {
        default: 'https://login.microsoftonline.com/',
        format: 'url',
        env: 'GEOFOLIA_OAUTH_HOST'
      },
      tenant: {
        default: null,
        format: String,
        env: 'GEOFOLIA_OAUTH_TENANT'
      }
    }
  },
  env: {
    default: 'dev',
    format: ['dev', 'production', 'test'],
    env: 'NODE_ENV'
  },
  environment: {
    default: 'development',
    format: ['development', 'staging', 'production', 'test'],
    env: 'APP_ENVIRONMENT'
  },
  reportErrors: {
    default: process.env.SENTRY_DSN && process.env.NODE_ENV === 'production',
    format: Boolean,
    nullable: true,
    env: 'REPORT_ERRORS'
  },
  jwtSecret: {
    sensitive: true,
    default: '',
    format: String,
    env: 'CARTOBIO_JWT_SECRET'
  },
  version: {
    default: version,
    format: String
  },
  douanes: {
    baseUrl: {
      default: 'http://bdd-cartobio/ws',
      format: 'url',
      env: 'DOUANES_BASE_URL'
    },
    socksProxy: {
      sensitive: true,
      default: '',
      format: 'url',
      env: 'DOUANES_SOCKS_PROXY'
    }
  },
  notifications: {
    endpoint: {
      default: 'https://back.agencebio.org',
      format: 'url',
      env: 'NOTIFICATIONS_AB_ENDPOINT'
    },
    origin: {
      default: '',
      format: 'url',
      env: 'NOTIFICATIONS_AB_ORIGIN'
    },
    publicKey: {
      default: `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA6BSGmQTXnUR5m0lUM5tT
Veg+JhEcQ5d22juQ3W/2iRK9kLGwOwXRVzJOJ+NM0GhP7OTKwxuvnwWXud2D9Qr8
yEDREH0ql4NgiOA7OVJok+1lDAyer5k3WAJDtOdacHjoh6fDSuR/owRmYz4dRSGn
JsPTOWq6erQ+RoW6tUgi3IfVwdJa0CzZGkGPMzGCTObuXLkltUDf2esXuC9RBHQJ
eGa8T1Ozc2Do44KiELvpn+RkONrVdkJjOvUiO6rDmpzO3eDSyhaYWSrD3e0PU41V
4Re+Ch8qQOowbKLKJGNY/A8kgGD7W9foHnfDvoZcC98GRlN56d61RnX4dFc5fgjb
TwIDAQAB
-----END PUBLIC KEY-----`,
      env: 'NOTIFICATIONS_AB_PUBLIC_KEY',
      format: 'pub-key'
    },
    serviceToken: {
      default: '',
      env: 'NOTIFICATIONS_AB_SERVICE_TOKEN',
      format: 'uuid'
    },
    sso: {
      host: {
        default: 'https://preprod-oauth.agencebio.org',
        format: 'url',
        env: 'NOTIFICATIONS_AB_SSO_HOST'
      },
      clientId: {
        default: null,
        format: String,
        env: 'NOTIFICATIONS_AB_SSO_CLIENT_ID'
      },
      clientSecret: {
        sensitive: true,
        default: null,
        format: String,
        env: 'NOTIFICATIONS_AB_SSO_CLIENT_SECRET'
      },
      authorizationMethod: {
        default: 'header',
        // body: in staging
        // header: in production
        format: ['body', 'header'],
        env: 'NOTIFICATIONS_AB_SSO_AUTHORIZATION_METHOD'
      },
      callbackUri: {
        default: 'https://cartobio.agencebio.org/api/auth-provider/agencebio/callback',
        format: 'url',
        env: 'NOTIFICATIONS_AB_SSO_CALLBACK_URI'
      }
    }
  },
  sentry: {
    dsn: {
      default: '',
      format: 'url',
      env: 'SENTRY_DSN'
    }
  },
  attestationsProductions: {
    storage: {
      // local : disque (ATTESTATIONS_PRODUCTIONS_DIRECTORY) ; s3 : bucket partagé, requis dès 2 réplicas de l'API
      default: 'local',
      format: ['local', 's3'],
      env: 'ATTESTATIONS_PRODUCTIONS_STORAGE'
    },
    directory: {
      default: '.',
      env: 'ATTESTATIONS_PRODUCTIONS_DIRECTORY'
    },
    s3: {
      endpoint: {
        // vide = AWS ; ex. MinIO : https://s3.exemple.org
        default: '',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_ENDPOINT'
      },
      region: {
        default: 'us-east-1',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_REGION'
      },
      bucket: {
        default: '',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_BUCKET'
      },
      prefix: {
        default: 'attestations/',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_PREFIX'
      },
      forcePathStyle: {
        // true pour MinIO et la plupart des S3 hors AWS
        default: true,
        format: Boolean,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_FORCE_PATH_STYLE'
      },
      accessKeyId: {
        sensitive: true,
        default: '',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_ACCESS_KEY_ID'
      },
      secretAccessKey: {
        sensitive: true,
        default: '',
        format: String,
        env: 'ATTESTATIONS_PRODUCTIONS_S3_SECRET_ACCESS_KEY'
      }
    }
  },
  mail: {
    mailUrl: {
      default: 'smtp://localhost:1025',
      format: 'url',
      env: 'MAIL_URL'
    }
  }
})
