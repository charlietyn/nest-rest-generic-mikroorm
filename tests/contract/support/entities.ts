import { Collection, EntitySchema } from '@mikro-orm/core';
import { RestModel, RestPivot } from '@charlietyn/nest-rest-generic-mikroorm';
import type { AggregateFunction, AggregatePermissions } from '@charlietyn/nest-rest-generic-mikroorm';

// The domain of the contract (contract/schema.sql) mapped with MikroORM, without decorators so that the
// same file runs on MikroORM 6 and 7. Foreign keys are mapped in both supported ways: as a relation only
// (`product`) and as a value next to a relation that is not persisted (`parent_id` + `parent`).

const TIMESTAMPS = ['created_at', 'updated_at'] as const;
const NUMERIC: readonly AggregateFunction[] = ['count', 'min', 'max', 'sum', 'avg'];
const ORDERED: readonly AggregateFunction[] = ['count', 'min', 'max'];

/** The generator's policy: totals on quantities, bounds on keys and dates, counts on the rest. */
function aggregates(columns: Readonly<Record<string, readonly AggregateFunction[] | null>>): AggregatePermissions {
  const permissions = Object.entries(columns).map(([name, functions]) => [name, functions ?? ['count']] as const);
  return { '*': ['count'], ...Object.fromEntries(permissions), created_at: ORDERED, updated_at: ORDERED };
}

/** The class path Laravel quotes in its 404. */
const laravelName = (model: string): string => `Modules\\Core\\Models\\${model}`;

@RestModel({
  qualifiedName: laravelName('Users'),
  relations: ['userProfiles', 'reviews', 'skills'],
  hidden: ['password', ...TIMESTAMPS],
  defaults: { is_active: true },
  aggregates: aggregates({ id: ORDERED, name: null, email: null, is_active: null }),
})
export class Users {
  id!: number;
  name!: string;
  email!: string;
  password!: string;
  is_active!: boolean;
  userProfiles = new Collection<UserProfiles>(this);
  reviews = new Collection<Reviews>(this);
  @RestPivot({ as: 'user_skills' })
  skills = new Collection<Skills>(this);
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({ qualifiedName: laravelName('UserProfiles'), relations: ['user'], hidden: TIMESTAMPS })
export class UserProfiles {
  id!: number;
  user_id!: number;
  user!: Users;
  bio?: string | null;
  birth_date?: string | null;
  website?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('Skills'),
  relations: [],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ id: ORDERED, name: null, category: null }),
})
export class Skills {
  id!: number;
  name!: string;
  category?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('Categories'),
  relations: ['parent', 'categories', 'products'],
  hidden: TIMESTAMPS,
  hierarchy: 'parent_id',
  aggregates: aggregates({ id: ORDERED, parent_id: ORDERED, name: null, slug: null, position: NUMERIC }),
})
export class Categories {
  id!: number;
  parent_id?: number | null;
  parent?: Categories | null;
  name!: string;
  slug!: string;
  position!: number;
  categories = new Collection<Categories>(this);
  products = new Collection<Products>(this);
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('Products'),
  relations: ['category', 'productPrices', 'reviews', 'tags'],
  hidden: [...TIMESTAMPS, 'deleted_at'],
  softDelete: 'deleted_at',
  defaults: { is_active: true },
  fieldsByRole: { Administrator: ['price', 'internal_code'], Editor: ['stock'] },
  aggregates: aggregates({
    id: ORDERED,
    category_id: ORDERED,
    sku: null,
    name: null,
    description: null,
    price: NUMERIC,
    stock: NUMERIC,
    is_active: null,
    status: null,
    released_on: ORDERED,
    available_at: ORDERED,
    metadata: null,
    internal_code: null,
    deleted_at: ORDERED,
  }),
})
export class Products {
  id!: number;
  category?: Categories | null;
  sku!: string;
  name!: string;
  description?: string | null;
  price!: string;
  stock!: number;
  is_active!: boolean;
  status!: string;
  released_on?: string | null;
  available_at?: Date | null;
  metadata?: unknown;
  internal_code?: string | null;
  deleted_at?: Date | null;
  productPrices = new Collection<ProductPrices>(this);
  reviews = new Collection<Reviews>(this);
  @RestPivot({ as: 'product_tags' })
  tags = new Collection<Tags>(this);
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('ProductPrices'),
  relations: ['product'],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ product_id: ORDERED, currency: null, amount: NUMERIC, valid_from: ORDERED }),
})
export class ProductPrices {
  product!: Products;
  currency!: string;
  amount!: string;
  valid_from?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('Tags'),
  relations: [],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ id: ORDERED, name: null, color: null }),
})
export class Tags {
  id!: number;
  name!: string;
  color?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({
  qualifiedName: laravelName('Reviews'),
  relations: ['product', 'user'],
  hidden: TIMESTAMPS,
  aggregates: aggregates({
    id: ORDERED,
    product_id: ORDERED,
    user_id: ORDERED,
    rating: NUMERIC,
    comment: null,
    reviewed_at: ORDERED,
  }),
})
export class Reviews {
  id!: number;
  product!: Products;
  user_id?: number | null;
  user?: Users | null;
  rating!: number;
  comment?: string | null;
  reviewed_at?: Date | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

@RestModel({ qualifiedName: laravelName('AuditNotes'), relations: [], hidden: TIMESTAMPS, aggregates: aggregates({ severity: NUMERIC }) })
export class AuditNotes {
  id!: number;
  product_id?: number | null;
  code!: string;
  message!: string;
  severity!: number;
  noted_on?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

/** N:M with a composite key. */
export class ProductTags {
  product!: Products;
  tag!: Tags;
  position!: number;
  is_primary!: boolean;
  created_at?: Date | null;
  updated_at?: Date | null;
}

/** N:M with a key of its own. */
export class UserSkills {
  id!: number;
  user!: Users;
  skill!: Skills;
  level!: number;
  certified!: boolean;
  note?: string | null;
  created_at?: Date | null;
  updated_at?: Date | null;
}

const id = { type: 'integer', primary: true, autoincrement: true } as const;
const text = (length: number) => ({ type: 'string', length }) as const;
const optional = (length: number) => ({ type: 'string', length, nullable: true }) as const;
const long = { type: 'text', nullable: true } as const;
const date = { type: 'date', nullable: true } as const;
const datetime = { type: 'datetime', length: 0, nullable: true } as const;
const money = { type: 'decimal', precision: 12, scale: 2 } as const;
const now = (): Date => new Date(Math.floor(Date.now() / 1000) * 1000);
const timestamps = {
  created_at: { ...datetime, onCreate: now },
  updated_at: { ...datetime, onCreate: now, onUpdate: now },
} as const;

export const MAIN_ENTITIES = [
  new EntitySchema<Users>({
    class: Users,
    tableName: 'users',
    properties: {
      id,
      name: text(80),
      email: text(120),
      password: text(255),
      is_active: { type: 'boolean', default: true },
      userProfiles: { kind: '1:m', entity: () => UserProfiles, mappedBy: 'user' },
      reviews: { kind: '1:m', entity: () => Reviews, mappedBy: 'user' },
      skills: {
        kind: 'm:n',
        entity: () => Skills,
        pivotEntity: () => UserSkills,
        joinColumn: 'user_id',
        inverseJoinColumn: 'skill_id',
      },
      ...timestamps,
    },
  }),
  new EntitySchema<UserProfiles>({
    class: UserProfiles,
    tableName: 'user_profiles',
    properties: {
      id,
      user_id: { type: 'integer' },
      user: { kind: 'm:1', entity: () => Users, fieldName: 'user_id', persist: false },
      bio: long,
      birth_date: date,
      website: optional(120),
      ...timestamps,
    },
  }),
  new EntitySchema<Skills>({
    class: Skills,
    tableName: 'skills',
    properties: { id, name: text(60), category: optional(40), ...timestamps },
  }),
  new EntitySchema<Categories>({
    class: Categories,
    tableName: 'categories',
    properties: {
      id,
      parent_id: { type: 'integer', nullable: true },
      parent: { kind: 'm:1', entity: () => Categories, fieldName: 'parent_id', persist: false, nullable: true },
      name: text(60),
      slug: text(60),
      position: { type: 'integer', default: 0 },
      categories: { kind: '1:m', entity: () => Categories, mappedBy: 'parent' },
      products: { kind: '1:m', entity: () => Products, mappedBy: 'category' },
      ...timestamps,
    },
  }),
  new EntitySchema<Products>({
    class: Products,
    tableName: 'products',
    properties: {
      id,
      category: { kind: 'm:1', entity: () => Categories, fieldName: 'category_id', nullable: true },
      sku: text(20),
      name: text(100),
      description: long,
      price: money,
      stock: { type: 'integer', default: 0 },
      is_active: { type: 'boolean', default: true },
      status: { type: 'string', length: 20, default: 'draft' },
      released_on: date,
      available_at: datetime,
      metadata: { type: 'json', nullable: true },
      internal_code: optional(40),
      deleted_at: datetime,
      productPrices: { kind: '1:m', entity: () => ProductPrices, mappedBy: 'product' },
      reviews: { kind: '1:m', entity: () => Reviews, mappedBy: 'product' },
      tags: {
        kind: 'm:n',
        entity: () => Tags,
        pivotEntity: () => ProductTags,
        joinColumn: 'product_id',
        inverseJoinColumn: 'tag_id',
      },
      ...timestamps,
    },
  }),
  new EntitySchema<ProductPrices>({
    class: ProductPrices,
    tableName: 'product_prices',
    properties: {
      product: { kind: 'm:1', entity: () => Products, fieldName: 'product_id', primary: true },
      currency: { type: 'string', length: 3, primary: true },
      amount: money,
      valid_from: date,
      ...timestamps,
    },
  }),
  new EntitySchema<Tags>({
    class: Tags,
    tableName: 'tags',
    properties: { id, name: text(40), color: optional(20), ...timestamps },
  }),
  new EntitySchema<Reviews>({
    class: Reviews,
    tableName: 'reviews',
    properties: {
      id,
      product: { kind: 'm:1', entity: () => Products, fieldName: 'product_id' },
      user_id: { type: 'integer', nullable: true },
      user: { kind: 'm:1', entity: () => Users, fieldName: 'user_id', persist: false, nullable: true },
      rating: { type: 'integer' },
      comment: long,
      reviewed_at: datetime,
      ...timestamps,
    },
  }),
  new EntitySchema<ProductTags>({
    class: ProductTags,
    tableName: 'product_tags',
    properties: {
      product: { kind: 'm:1', entity: () => Products, fieldName: 'product_id', primary: true },
      tag: { kind: 'm:1', entity: () => Tags, fieldName: 'tag_id', primary: true },
      position: { type: 'integer', default: 0 },
      is_primary: { type: 'boolean', default: false },
      ...timestamps,
    },
  }),
  new EntitySchema<UserSkills>({
    class: UserSkills,
    tableName: 'user_skills',
    properties: {
      id,
      user: { kind: 'm:1', entity: () => Users, fieldName: 'user_id' },
      skill: { kind: 'm:1', entity: () => Skills, fieldName: 'skill_id' },
      level: { type: 'integer', default: 1 },
      certified: { type: 'boolean', default: false },
      note: optional(120),
      ...timestamps,
    },
  }),
];

export const AUX_ENTITIES = [
  new EntitySchema<AuditNotes>({
    class: AuditNotes,
    tableName: 'audit_notes',
    properties: {
      id,
      product_id: { type: 'integer', nullable: true },
      code: text(30),
      message: text(200),
      severity: { type: 'integer', default: 1 },
      noted_on: date,
      ...timestamps,
    },
  }),
];
