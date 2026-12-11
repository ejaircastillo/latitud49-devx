//// Treasury M-of-N floor — project-owned regression tests (see
//// ../../spec/treasury.md §5 "Threshold rejection").
////
//// The treasury uses the contracts-library *reference* `smart_wallet`
//// validator, which ships precompiled in `@contracts-library/meshjs` and is NOT
//// part of this project's blueprint. Its `Spend` branch authorizes a payout
//// with `checks.signed_m_of_n(tx, settings_policy, settings_token_name)`: it
//// reads `WalletConfig { members, threshold }` from the Settings reference
//// input and counts the members in `extra_signatories`.
////
//// These tests call that same entry point with the configuration this project
//// deploys (2-of-3), so a bump of `contracts-library-aiken` that changes the
//// floor's semantics fails `aiken check` here. They exercise ONLY what the
//// validator sees: `extra_signatories` (the body's required signers). Whether
//// the matching vkey witnesses are present is a ledger (phase-1) check that a
//// script can never observe; it is tested off-chain, separately.

use cardano/address
use cardano/assets.{add, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/checks.{signed_m_of_n}
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types

const member_a = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const member_b = #"b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2"

const member_c = #"c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"

const outsider = #"d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4"

/// Policy id of the wallet-config Settings instance (a validator parameter of
/// the wallet, never read from a datum or redeemer).
const config_policy =
  #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"

/// "settings", the contracts-library Settings NFT name.
const config_token = "settings"

const other_policy = #"0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f"

/// The configuration this project launches: 2 of {A, B, C}.
fn treasury_config() -> WalletConfig {
  WalletConfig { members: [member_a, member_b, member_c], threshold: 2 }
}

fn config_input(
  config: WalletConfig,
  policy: ByteArray,
  extra_token: Bool,
) -> Input {
  let current: Data = config
  let base = from_lovelace(2_000_000) |> add(policy, config_token, 1)
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
      output_index: 0,
    },
    output: Output {
      address: address.from_script(policy),
      value: if extra_token {
        base |> add(other_policy, "junk", 1)
      } else {
        base
      },
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// A spend as the validator sees it: the Settings UTxO as a reference input
/// and `signers` as the body's required signers (`extra_signatories`).
fn spend_tx(config: WalletConfig, signers: List<ByteArray>) -> Transaction {
  Transaction {
    ..placeholder,
    reference_inputs: [config_input(config, config_policy, False)],
    extra_signatories: signers,
  }
}

fn floor(tx: Transaction) -> Bool {
  signed_m_of_n(tx, config_policy, config_token)
}

// ------------------------------------------------------------ threshold met

test two_of_three_ab_authorizes() {
  floor(spend_tx(treasury_config(), [member_a, member_b]))
}

test two_of_three_bc_authorizes() {
  floor(spend_tx(treasury_config(), [member_c, member_b]))
}

test three_of_three_authorizes() {
  floor(spend_tx(treasury_config(), [member_a, member_b, member_c]))
}

test outsider_signature_is_ignored_not_harmful() {
  floor(spend_tx(treasury_config(), [outsider, member_a, member_c]))
}

// ------------------------------------------------- threshold rejection (M-1)
// The floor returns False (a clean rejection, not a crash), so these assert
// `!floor(..)` rather than `fail`: a test that crashed for an unrelated reason
// cannot pass as a rejection.

test one_of_three_is_rejected() {
  !floor(spend_tx(treasury_config(), [member_a]))
}

test no_signer_is_rejected() {
  !floor(spend_tx(treasury_config(), []))
}

test duplicate_signer_counts_once() {
  // The same key listed twice is still one member.
  !floor(spend_tx(treasury_config(), [member_a, member_a]))
}

test outsider_does_not_complete_quorum() {
  !floor(spend_tx(treasury_config(), [member_a, outsider]))
}

// ---------------------------------------------- invalid configs halt spends

test zero_threshold_is_rejected() {
  let config = WalletConfig { ..treasury_config(), threshold: 0 }
  !floor(spend_tx(config, [member_a, member_b, member_c]))
}

test threshold_above_members_is_rejected() {
  let config = WalletConfig { ..treasury_config(), threshold: 4 }
  !floor(spend_tx(config, [member_a, member_b, member_c]))
}

test duplicate_members_shrink_the_set() {
  // [A, A, B] is the set {A, B}: a threshold of 3 is unreachable.
  let config = WalletConfig {
    members: [member_a, member_a, member_b],
    threshold: 3,
  }
  !floor(spend_tx(config, [member_a, member_b, member_c]))
}

// ------------------------------------------- the Settings reference input
// A missing or malformed config is an error inside the library (`expect`),
// which halts every spend: these are `fail` tests.

test missing_config_reference_is_rejected() fail {
  floor(Transaction { ..placeholder, extra_signatories: [member_a, member_b] })
}

test config_under_foreign_policy_is_ignored() fail {
  // A look-alike "settings" token under another policy is not the config.
  floor(
    Transaction {
      ..placeholder,
      reference_inputs: [config_input(treasury_config(), other_policy, False)],
      extra_signatories: [member_a, member_b],
    },
  )
}

test config_utxo_with_extra_assets_is_rejected() fail {
  // has_nft_strict: the Settings UTxO may hold only its NFT and ada.
  floor(
    Transaction {
      ..placeholder,
      reference_inputs: [config_input(treasury_config(), config_policy, True)],
      extra_signatories: [member_a, member_b],
    },
  )
}

test config_without_inline_datum_is_rejected() fail {
  let input = config_input(treasury_config(), config_policy, False)
  floor(
    Transaction {
      ..placeholder,
      reference_inputs: [
        Input { ..input, output: Output { ..input.output, datum: NoDatum } },
      ],
      extra_signatories: [member_a, member_b],
    },
  )
}
