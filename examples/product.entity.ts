import { defineEntity, type InferEntity } from '@mikro-orm/core';
import { registerRestEntity } from '@charlietyn/nest-rest-generic-mikroorm';
import { Category } from './category.entity.js';

export const Product = defineEntity({
  name: 'Product',
  properties: (p) => ({
    id: p.integer().primary(),
    name: p.string(),
    price: p.decimal(),
    categoryId: p.integer().fieldName('category_id').nullable(),
    category: p.manyToOne(Category).fieldName('category_id').persist(false).nullable(),
    deletedAt: p.datetime().nullable(),
  }),
});

export type Product = InferEntity<typeof Product>;

registerRestEntity<Product>(Product, {
  model: 'Product',
  relations: ['category'],
  allowedFields: ['id', 'name', 'price', 'categoryId', 'deletedAt'],
  hiddenFields: [],
  softDeleteField: 'deletedAt',
  defaultPageSize: 20,
});
