import { BrandService } from '../../modules/brand/brand.service';
import { Mock } from '../types';

export const createBrandServiceStub = (): Mock<BrandService> => ({
  resolveBrandId: jest.fn(),
  resolveBrandName: jest.fn(),
  refreshBrandMaps: jest.fn(),
  refreshBrandMap: jest.fn(),
  getBrandData: jest.fn(),
  refreshCache: jest.fn(),
  fetchCaffeineComparison: jest.fn(),
  getPopularProducts: jest.fn(),
});
