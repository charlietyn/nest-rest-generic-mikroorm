import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { GenericRestModule } from '@charlietyn/nest-rest-generic-mikroorm';
import { Product } from './product.entity.js';
import { Category } from './category.entity.js';
import { ProductController } from './product.controller.js';
import { ProductService } from './product.service.js';

@Module({
  imports: [MikroOrmModule.forFeature([Product, Category])],
  controllers: [ProductController],
  providers: [ProductService],
})
export class ProductModule {}

/** Once, in the root module: `MikroOrmModule.forRoot(...)` and this one. */
export const RestModule = GenericRestModule.forRoot({ config: { filtering: { maxDepth: 4 } } });
