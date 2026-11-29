# Programme Solana `aimarket` (Anchor 1.2)

`aimarket/src/lib.rs` contient les instructions suivantes :

| Instruction | Rôle |
|---|---|
| `initialize(commission_bps)` | Crée la configuration (PDA `config`) : autorité, trésorerie, commission (50 % au maximum) |
| `set_commission(bps)` | Modifie la commission (autorité uniquement) |
| `pay_sol(order_ref, amount)` | Paiement en SOL réparti atomiquement : créateur et trésorerie |
| `pay_token(order_ref, amount)` | Même chose en jetons SPL (USDC, Token et Token-2022) |
| `issue_license(product_ref, order_ref, expires_at)` | Inscrit une licence (PDA `license`, par titulaire et par produit) |
| `revoke_license()` | Révoque une licence (remboursement, fraude) |

Aucune donnée personnelle n'est écrite on-chain : `order_ref` et `product_ref` sont des empreintes opaques de 32 octets.

## État

Le programme est **écrit mais pas encore compilé ni déployé**. La machine de développement n'a ni les outils C++ de Visual Studio, ni WSL.

L'application **n'en dépend pas**. Elle construit elle-même une transaction de deux virements directs (créateur et trésorerie), avec une clé de référence et un mémo, puis le serveur la vérifie après finalisation. Le résultat est équivalent : répartition atomique, sans garde des fonds.

Le programme apporte en plus un registre de licences on-chain et une commission imposée par le contrat lui-même.

## Compiler, tester, déployer (Devnet)

Il faut WSL (Ubuntu) ou Linux/macOS, avec Rust, la [Solana CLI](https://solana.com/docs/intro/installation) et [Anchor](https://www.anchor-lang.com/docs/installation).

```bash
cargo test --manifest-path programs/aimarket/Cargo.toml   # tests unitaires (répartition)
anchor keys sync      # génère la paire de clés du programme et met à jour declare_id!
anchor build
solana config set --url devnet
anchor deploy --provider.cluster devnet
```

Sous Windows sans WSL, il faut installer « Visual Studio Build Tools » (charge de travail C++) pour lancer `cargo test`.

Avant tout déploiement sur Mainnet :
- faites auditer le programme par une entreprise spécialisée ;
- transférez l'autorité de mise à jour à un multisig (Squads).
