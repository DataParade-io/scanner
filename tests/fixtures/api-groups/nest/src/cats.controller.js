import { Controller, Get, Post } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get()
  findAll() {}

  @Post()
  create() {}
}

@Controller('v1/dogs')
export class DogsController {
  @Get(':id')
  findOne() {}
}
