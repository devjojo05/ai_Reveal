//! Programme Solana (Anchor) d'ai_Reveal.
//!
//! - `initialize` / `set_commission` : configuration (autorité, trésorerie, commission en bps).
//! - `pay_sol` / `pay_token` : paiement d'une commande, réparti ATOMIQUEMENT entre le
//!   créateur et la trésorerie selon la commission configurée ; un événement porte la
//!   référence de la commande (32 octets opaques : aucune donnée personnelle on-chain).
//! - `issue_license` / `revoke_license` : registre des licences (droits d'usage), tenu par
//!   l'autorité de la plateforme après vérification du paiement.
//!
//! La part revenant au créateur ne transite jamais par la plateforme.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

declare_id!("ACAsM4Hr7KA8mJcQ2LmUfv1aYW3s61vPywc77GbSc9rF");

pub const MAX_COMMISSION_BPS: u16 = 5_000;
pub const BPS: u64 = 10_000;

#[program]
pub mod aimarket {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, commission_bps: u16) -> Result<()> {
        require!(commission_bps <= MAX_COMMISSION_BPS, MarketError::CommissionTooHigh);
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.treasury = ctx.accounts.treasury.key();
        config.commission_bps = commission_bps;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn set_commission(ctx: Context<UpdateConfig>, commission_bps: u16) -> Result<()> {
        require!(commission_bps <= MAX_COMMISSION_BPS, MarketError::CommissionTooHigh);
        ctx.accounts.config.commission_bps = commission_bps;
        Ok(())
    }

    /// Paiement en SOL : `amount` lamports, répartis créateur / trésorerie.
    pub fn pay_sol(ctx: Context<PaySol>, order_ref: [u8; 32], amount: u64) -> Result<()> {
        require!(amount > 0, MarketError::InvalidAmount);
        let (creator_share, platform_share) = split(amount, ctx.accounts.config.commission_bps)?;
        let program = ctx.accounts.system_program.to_account_info();
        if creator_share > 0 {
            system_program::transfer(
                CpiContext::new(program.clone(), system_program::Transfer {
                    from: ctx.accounts.buyer.to_account_info(),
                    to: ctx.accounts.creator.to_account_info(),
                }),
                creator_share,
            )?;
        }
        if platform_share > 0 {
            system_program::transfer(
                CpiContext::new(program, system_program::Transfer {
                    from: ctx.accounts.buyer.to_account_info(),
                    to: ctx.accounts.treasury.to_account_info(),
                }),
                platform_share,
            )?;
        }
        emit!(OrderPaid {
            order_ref,
            buyer: ctx.accounts.buyer.key(),
            creator: ctx.accounts.creator.key(),
            mint: None,
            amount,
            creator_share,
            platform_share,
        });
        Ok(())
    }

    /// Paiement en jetons SPL (USDC) : comptes de jetons associés du créateur et de la trésorerie.
    pub fn pay_token(ctx: Context<PayToken>, order_ref: [u8; 32], amount: u64) -> Result<()> {
        require!(amount > 0, MarketError::InvalidAmount);
        let (creator_share, platform_share) = split(amount, ctx.accounts.config.commission_bps)?;
        let decimals = ctx.accounts.mint.decimals;
        for (to, share) in [
            (ctx.accounts.creator_token.to_account_info(), creator_share),
            (ctx.accounts.treasury_token.to_account_info(), platform_share),
        ] {
            if share == 0 {
                continue;
            }
            token_interface::transfer_checked(
                CpiContext::new(ctx.accounts.token_program.to_account_info(), TransferChecked {
                    from: ctx.accounts.buyer_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to,
                    authority: ctx.accounts.buyer.to_account_info(),
                }),
                share,
                decimals,
            )?;
        }
        emit!(OrderPaid {
            order_ref,
            buyer: ctx.accounts.buyer.key(),
            creator: ctx.accounts.creator_token.owner,
            mint: Some(ctx.accounts.mint.key()),
            amount,
            creator_share,
            platform_share,
        });
        Ok(())
    }

    /// Inscrit une licence (droit d'usage) : `product_ref` est l'empreinte opaque du produit.
    pub fn issue_license(ctx: Context<IssueLicense>, product_ref: [u8; 32], order_ref: [u8; 32], expires_at: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at == 0 || expires_at > now, MarketError::InvalidExpiry);
        let license = &mut ctx.accounts.license;
        license.owner = ctx.accounts.owner.key();
        license.product_ref = product_ref;
        license.order_ref = order_ref;
        license.issued_at = now;
        license.expires_at = expires_at;
        license.revoked = false;
        license.bump = ctx.bumps.license;
        Ok(())
    }

    /// Révoque une licence (remboursement, fraude).
    pub fn revoke_license(ctx: Context<RevokeLicense>) -> Result<()> {
        ctx.accounts.license.revoked = true;
        Ok(())
    }
}

/// Répartition : commission arrondie à l'unité inférieure, jamais en faveur de la plateforme.
pub fn split(amount: u64, commission_bps: u16) -> Result<(u64, u64)> {
    let platform = (amount as u128)
        .checked_mul(commission_bps as u128)
        .ok_or(MarketError::Overflow)?
        / BPS as u128;
    let platform = platform as u64;
    Ok((amount - platform, platform))
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub commission_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct License {
    pub owner: Pubkey,
    pub product_ref: [u8; 32],
    pub order_ref: [u8; 32],
    pub issued_at: i64,
    /// 0 = permanente.
    pub expires_at: i64,
    pub revoked: bool,
    pub bump: u8,
}

#[event]
pub struct OrderPaid {
    pub order_ref: [u8; 32],
    pub buyer: Pubkey,
    pub creator: Pubkey,
    pub mint: Option<Pubkey>,
    pub amount: u64,
    pub creator_share: u64,
    pub platform_share: u64,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: adresse publique de la trésorerie, seulement enregistrée.
    pub treasury: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct PaySol<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = treasury)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub buyer: Signer<'info>,
    /// CHECK: wallet du créateur (destinataire), choisi par l'acheteur depuis la fiche produit.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: vérifié par `has_one = treasury`.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PayToken<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub buyer: Signer<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = buyer)]
    pub buyer_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint)]
    pub creator_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint, constraint = treasury_token.owner == config.treasury @ MarketError::WrongTreasury)]
    pub treasury_token: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(product_ref: [u8; 32])]
pub struct IssueLicense<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: titulaire de la licence (wallet de l'acheteur).
    pub owner: UncheckedAccount<'info>,
    #[account(init, payer = authority, space = 8 + License::INIT_SPACE, seeds = [b"license", owner.key().as_ref(), product_ref.as_ref()], bump)]
    pub license: Account<'info, License>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeLicense<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
    #[account(mut, seeds = [b"license", license.owner.as_ref(), license.product_ref.as_ref()], bump = license.bump)]
    pub license: Account<'info, License>,
}

#[error_code]
pub enum MarketError {
    #[msg("Commission supérieure au maximum autorisé (50 %).")]
    CommissionTooHigh,
    #[msg("Montant invalide.")]
    InvalidAmount,
    #[msg("Date d'expiration invalide.")]
    InvalidExpiry,
    #[msg("Compte de trésorerie incorrect.")]
    WrongTreasury,
    #[msg("Dépassement arithmétique.")]
    Overflow,
}

#[cfg(test)]
mod tests {
    use super::split;

    #[test]
    fn split_preserves_total_and_rounds_down_commission() {
        for amount in [0u64, 1, 9, 999, 1_000_000, u64::MAX / 10_000] {
            for bps in [0u16, 1, 999, 1_000, 2_500, 5_000] {
                let (creator, platform) = split(amount, bps).unwrap();
                assert_eq!(creator + platform, amount);
                assert!(platform as u128 * 10_000 <= amount as u128 * bps as u128);
            }
        }
        assert_eq!(split(1_000_000_000, 1_000).unwrap(), (900_000_000, 100_000_000));
    }
}
