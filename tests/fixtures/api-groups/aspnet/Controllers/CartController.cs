using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("api/[controller]")]
public class CartController : ControllerBase
{
    [HttpGet]
    public IActionResult Get() => Ok();

    [HttpPost("items")]
    public IActionResult Add() => Ok();
}
