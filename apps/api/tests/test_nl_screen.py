"""NL screener parser: deterministic translation into bounded filters."""
from quontra_api.nl_screen import parse_screen_query


def test_market_detection():
    assert parse_screen_query("india stocks")["market"] == "india"
    assert parse_screen_query("nifty breakouts")["market"] == "india"
    assert parse_screen_query("eur/usd movers")["market"] == "forex"
    assert parse_screen_query("bitcoin gainers")["market"] == "crypto"
    assert parse_screen_query("s&p 500")["market"] == "indices"
    # default when nothing matches
    assert parse_screen_query("show me something", default_market="forex")["market"] == "forex"


def test_percent_up_and_down():
    s = parse_screen_query("india stocks up more than 2%")
    assert s["min_change_pct"] == 2.0
    assert s["max_change_pct"] is None
    s = parse_screen_query("crypto down more than 1.5%")
    assert s["max_change_pct"] == -1.5


def test_bare_gainers_losers():
    assert parse_screen_query("top gainers")["min_change_pct"] == 0.0
    assert parse_screen_query("losers")["max_change_pct"] == 0.0


def test_price_bounds():
    s = parse_screen_query("crypto price above 100 under 500")
    assert s["min_price"] == 100.0
    assert s["max_price"] == 500.0


def test_percent_not_confused_with_price():
    # "above 2%" is a change filter, not a price filter
    s = parse_screen_query("crypto above 2%")
    assert s["min_change_pct"] == 2.0
    assert s["min_price"] is None


def test_volume():
    s = parse_screen_query("crypto volume above 1m")
    assert s["min_volume"] == 1_000_000.0
    s = parse_screen_query("high volume movers")
    assert s["sort"] == "volume"


def test_breakout_and_near_low():
    assert parse_screen_query("breakout near high")["range_pos_min"] == 0.8
    assert parse_screen_query("breakouts")["range_pos_min"] == 0.8
    assert parse_screen_query("near low")["range_pos_max"] == 0.2


def test_limit():
    assert parse_screen_query("top 10 gainers")["limit"] == 10
    assert parse_screen_query("top 500 gainers")["limit"] == 60  # capped


def test_no_filters_is_honest():
    s = parse_screen_query("hello there")
    # only the market echo is "understood" — no invented constraints
    assert len(s["understood"]) == 1
    assert s["min_change_pct"] is None and s["max_price"] is None
