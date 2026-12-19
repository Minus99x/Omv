// Disposable test fixture only. Not part of the OmegaVault policy package.
module omega_test_asset::omega_test_asset;

use sui::coin;

public struct OMEGA_TEST_ASSET has drop {}

fun init(witness: OMEGA_TEST_ASSET, ctx: &mut TxContext) {
    let (mut cap, metadata) = coin::create_currency(
        witness, 0, b"OVTEST", b"OmegaVault isolated test asset",
        b"Disposable local ledger fixture only", option::none(), ctx,
    );
    let coin_a = coin::mint(&mut cap, 713, ctx);
    let coin_b = coin::mint(&mut cap, 911, ctx);
    transfer::public_transfer(coin_a, ctx.sender());
    transfer::public_transfer(coin_b, ctx.sender());
    transfer::public_freeze_object(metadata);
    transfer::public_transfer(cap, ctx.sender());
}
