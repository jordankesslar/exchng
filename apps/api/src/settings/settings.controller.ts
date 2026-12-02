import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/auth.guard';
import { SettingsService, initials } from './settings.service';

@Public()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Public branding payload consumed by titles, meta tags and the shell. */
  @Get('public')
  async publicSettings() {
    const brand = await this.settings.brand();
    const features = await this.settings.features();
    return {
      brand: {
        name: brand.name,
        shortName: brand.shortName,
        tagline: brand.tagline,
        logoLight: brand.logoLight ?? null,
        logoDark: brand.logoDark ?? null,
        favicon: brand.favicon ?? null,
        primaryColor: brand.primaryColor,
        accentColor: brand.accentColor,
        supportEmail: brand.supportEmail,
        footerText: brand.footerText,
        priceAttribution: brand.priceAttribution,
        initials: initials(brand.name),
        socials: brand.socials,
      },
      features,
    };
  }
}
