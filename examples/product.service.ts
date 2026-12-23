import { Injectable } from '@nestjs/common';
import { BaseService, InjectRestRuntime, type CoreRuntime } from '@charlietyn/nest-rest-generic-mikroorm';
import { Product } from './product.entity.js';

@Injectable()
export class ProductService extends BaseService<Product> {
  constructor(@InjectRestRuntime() runtime: CoreRuntime) {
    super(runtime, Product, { fieldWriteMode: 'silent' });
  }
}
