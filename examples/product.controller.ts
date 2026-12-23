import { Controller } from '@nestjs/common';
import { RestController } from '@charlietyn/nest-rest-generic-mikroorm';
import { ProductService } from './product.service.js';

@Controller('products')
export class ProductController extends RestController {
  constructor(service: ProductService) {
    super(service, { relations: { category: {} } });
  }
}
