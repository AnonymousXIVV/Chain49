<?php
declare(strict_types=1);

namespace CIQ\Lib;

/**
 * Static asset pricing table used by the trade endpoint.
 *
 * The project is a Managed Simulation (ARCHITECTURE.md §1) — there is no
 * external market data feed and no clearing house. Prices are fixed here so
 * trades are deterministic across requests. The numbers are USD-per-unit and
 * roughly track real spot at the time of writing; admins can edit this file
 * to adjust the simulation. Every conversion routes through USD as the
 * reference asset (so we never need a full pair matrix).
 *
 * `decimals` is the asset's INTEGER minor-unit scale on the wire (matches the
 * column scaling on `balances`):
 *   USD  → cents          (1 USD = 1e2 minor)
 *   BTC  → satoshis       (1 BTC = 1e8 minor)
 *   ETH  → gwei           (1 ETH = 1e9 minor — fits in INTEGER)
 *   USDT → minor          (1 USDT = 1e2 minor)
 */
final class Pricing
{
    /**
     * USD spot price for one whole unit of each asset, plus its minor-unit
     * decimals scale. Returned by snapshot() so handlers can render the rate
     * back to the client.
     *
     * @var array<string,array{usd:float,decimals:int}>
     */
    private const TABLE = [
        'USD'  => ['usd' => 1.00,    'decimals' => 2],
        'BTC'  => ['usd' => 67250.0, 'decimals' => 8],
        'ETH'  => ['usd' => 3520.18, 'decimals' => 9],
        'USDT' => ['usd' => 1.00,    'decimals' => 2],
    ];

    /** Assets that the trade endpoint will accept on either side of a swap. */
    public const TRADABLE = ['USD', 'BTC', 'ETH', 'USDT'];

    /** True if the given ticker is in our static price table. */
    public static function isSupported(string $asset): bool
    {
        return isset(self::TABLE[strtoupper($asset)]);
    }

    /** Decimal scale of the asset's minor-unit storage. */
    public static function decimals(string $asset): int
    {
        $key = strtoupper($asset);
        if (!isset(self::TABLE[$key])) {
            throw new \InvalidArgumentException("unsupported asset: $asset");
        }
        return self::TABLE[$key]['decimals'];
    }

    /** USD spot for one whole unit of `asset`. */
    public static function usdPrice(string $asset): float
    {
        $key = strtoupper($asset);
        if (!isset(self::TABLE[$key])) {
            throw new \InvalidArgumentException("unsupported asset: $asset");
        }
        return self::TABLE[$key]['usd'];
    }

    /**
     * Convert `amountMinor` of `fromAsset` into the equivalent integer
     * minor-unit amount of `toAsset` using the static USD price as the bridge.
     * Returns the result rounded *down* (truncation) so a chain of round-trip
     * conversions can never mint value.
     *
     * Returns 0 when the input is too small to be representable in the target
     * unit (e.g. 1 satoshi → "X" cents where X rounds to zero); the route is
     * expected to surface this as a user-facing 422.
     */
    public static function convertMinor(int $amountMinor, string $fromAsset, string $toAsset): int
    {
        if ($amountMinor < 0) {
            throw new \InvalidArgumentException('amount must be non-negative');
        }
        $fromWhole = $amountMinor / pow(10, self::decimals($fromAsset));
        $usd       = $fromWhole * self::usdPrice($fromAsset);
        $toWhole   = $usd / self::usdPrice($toAsset);
        $toMinor   = $toWhole * pow(10, self::decimals($toAsset));
        // Truncate (floor) — never round up.
        return (int)floor($toMinor);
    }

    /**
     * Snapshot of the prices used for a single trade so the response can echo
     * the rate back to the client (useful for the UI's "you'll receive X"
     * confirmation step).
     *
     * @return array{
     *   from_asset:string, to_asset:string,
     *   from_price_usd:float, to_price_usd:float,
     *   rate:float
     * }
     */
    public static function snapshot(string $fromAsset, string $toAsset): array
    {
        $from = strtoupper($fromAsset);
        $to   = strtoupper($toAsset);
        $fp   = self::usdPrice($from);
        $tp   = self::usdPrice($to);
        return [
            'from_asset'     => $from,
            'to_asset'       => $to,
            'from_price_usd' => $fp,
            'to_price_usd'   => $tp,
            // Whole units of `to` per one whole unit of `from`.
            'rate'           => $tp > 0 ? ($fp / $tp) : 0.0,
        ];
    }

    /**
     * Map an asset ticker to the column name on the `balances` table.
     * Centralised so handlers can't drift from the schema's column naming.
     * CARD is intentionally excluded — the card_minor balance is admin-managed
     * (top-ups via balance_inject), not user-tradable.
     */
    public static function balanceColumn(string $asset): string
    {
        return match (strtoupper($asset)) {
            'USD'  => 'fiat_minor',
            'BTC'  => 'btc_sat',
            'ETH'  => 'eth_wei_e9',
            'USDT' => 'usdt_minor',
            'CARD' => 'card_minor',
            default => throw new \InvalidArgumentException("no balance column for asset: $asset"),
        };
    }
}
