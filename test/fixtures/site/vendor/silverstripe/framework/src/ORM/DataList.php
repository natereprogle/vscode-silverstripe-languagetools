<?php
namespace SilverStripe\ORM;

class DataList
{
    public function limit(?int $length, int $offset = 0): static {}
    public function count(): int {}
}
